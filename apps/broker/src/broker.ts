import { createServer, type Server } from 'net';
import { timingSafeEqual } from 'crypto';
import { Aedes } from 'aedes';
import type { PrismaClient } from '@scent/database';
import { verifySecret } from '@scent/database';
import { aclAllows, TOPIC_PREFIX } from '@scent/device-core';

/**
 * Local MQTT broker for development (Aedes). Applies the same rules intended for a production
 * Mosquitto deployment:
 *  - no anonymous access;
 *  - the API service account may use the scent/v1/# namespace;
 *  - each device authenticates with its own credentials (scrypt hash in ProvisionedDevice) and
 *    may only publish its own uplinks / subscribe to its own command topic (SPP/1 ACL).
 */
export interface BrokerOptions {
  port: number;
  serviceUsername: string;
  servicePassword: string;
  prisma: PrismaClient;
  log?: (msg: string) => void;
}

type Principal = { kind: 'service' } | { kind: 'device'; serials: string[]; username: string };

const principals = new WeakMap<object, Principal>();

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export async function startBroker(opts: BrokerOptions): Promise<{ server: Server; aedes: Aedes; close: () => Promise<void> }> {
  const log = opts.log ?? (() => {});
  const aedes = await Aedes.createBroker({
    authenticate: (client, username, password, done) => {
      const fail = () => {
        const err = Object.assign(new Error('Bad username or password'), { returnCode: 4 });
        done(err as never, false);
      };
      const user = username ?? '';
      const pass = password?.toString('utf8') ?? '';
      if (!user || !pass) return fail();
      if (user === opts.serviceUsername) {
        if (!safeEqual(pass, opts.servicePassword)) return fail();
        principals.set(client, { kind: 'service' });
        return done(null, true);
      }
      opts.prisma.provisionedDevice
        .findUnique({ where: { mqttUsername: user } })
        .then(async (dev) => {
          if (!dev || !(await verifySecret(pass, dev.mqttPasswordHash))) return fail();
          principals.set(client, { kind: 'device', serials: dev.aclSerials, username: user });
          done(null, true);
        })
        .catch(() => fail());
    },
    authorizePublish: (client, packet, callback) => {
      if (!client) return callback(null); // broker-internal (e.g. last will already authorised at connect)
      const p = principals.get(client);
      if (!p) return callback(new Error('Not authenticated'));
      if (packet.topic.startsWith('$SYS')) return callback(new Error('Forbidden'));
      if (p.kind === 'service') return callback(packet.topic.startsWith(`${TOPIC_PREFIX}/`) ? null : new Error('Forbidden'));
      if (!aclAllows(p.serials, packet.topic, 'publish')) {
        log(`ACL deny publish ${p.username} → ${packet.topic}`);
        return callback(new Error('Forbidden'));
      }
      callback(null);
    },
    authorizeSubscribe: (client, sub, callback) => {
      const p = principals.get(client);
      if (!p) return callback(new Error('Not authenticated'));
      if (p.kind === 'service') return callback(null, sub.topic.startsWith(`${TOPIC_PREFIX}/`) ? sub : null);
      if (!aclAllows(p.serials, sub.topic, 'subscribe')) {
        log(`ACL deny subscribe ${p.username} → ${sub.topic}`);
        return callback(null, null);
      }
      callback(null, sub);
    },
  });
  const server = createServer(aedes.handle as (s: import('net').Socket) => void);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, () => resolve());
  });
  return {
    server,
    aedes,
    close: () =>
      new Promise<void>((resolve) => {
        aedes.close(() => server.close(() => resolve()));
      }),
  };
}
