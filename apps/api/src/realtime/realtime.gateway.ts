import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { RealtimeEvent } from '@scent/shared-types';
import { AccessService } from '../common/access';

/**
 * Live updates over socket.io. Clients authenticate with their access token and join their
 * organization room; membership is verified server-side before joining (tenant isolation).
 */
@Injectable()
@WebSocketGateway({ cors: { origin: true }, path: '/realtime' })
export class RealtimeGateway implements OnGatewayConnection {
  private readonly logger = new Logger('Realtime');
  @WebSocketServer() server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly access: AccessService,
  ) {}

  async handleConnection(socket: Socket) {
    try {
      const token = String(socket.handshake.auth?.token ?? '');
      const orgId = String(socket.handshake.auth?.organizationId ?? '');
      const payload = this.jwt.verify<{ sub: string; typ: string }>(token);
      if (payload.typ !== 'access') throw new Error('bad token');
      const member = await this.access.resolveMember(payload.sub, orgId);
      if (!member) throw new Error('not a member');
      socket.data.userId = payload.sub;
      socket.data.scope = member.locationScope ? [...member.locationScope] : null;
      await socket.join([`org:${orgId}`, `user:${payload.sub}`]);
      socket.emit('ready', { organizationId: orgId });
    } catch {
      socket.emit('error', { code: 'UNAUTHORIZED' });
      socket.disconnect(true);
    }
  }

  /** Emits to members of an organization who can see the given location (null = all members). */
  emitToOrg(organizationId: string, event: RealtimeEvent, payload: unknown, locationId?: string | null) {
    if (!this.server) return;
    const room = this.server.to(`org:${organizationId}`);
    if (locationId === undefined) {
      room.emit(event, payload);
      return;
    }
    void this.server
      .in(`org:${organizationId}`)
      .fetchSockets()
      .then((sockets) => {
        for (const s of sockets) {
          const scope = s.data.scope as string[] | null;
          if (!scope || (locationId && scope.includes(locationId))) s.emit(event, payload);
        }
      })
      .catch((e) => this.logger.warn(e.message));
  }

  emitToUser(userId: string, event: RealtimeEvent, payload: unknown) {
    this.server?.to(`user:${userId}`).emit(event, payload);
  }
}
