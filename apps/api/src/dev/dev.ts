import { Controller, Get, Headers, NotFoundException, Post, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { timingSafeEqual } from 'crypto';
import { hashSecret, randomClaimCode, randomToken } from '@scent/database';
import { z } from '@scent/validation';
import { ConfigService, PrismaService, ZBody, forbidden } from '../common/core';
import { Public } from '../common/access';
import { IotService } from '../iot/iot.service';

/**
 * DEVELOPMENT-ONLY endpoints. Every route 404s unless the matching dev flag is on and
 * NODE_ENV is not production.
 */
@ApiExcludeController()
@Public()
@Controller('dev')
export class DevController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly iot: IotService,
  ) {}

  /** Local stand-in for an email inbox: shows verification/reset/invitation messages. */
  @Get('mailbox')
  async mailbox(@Query('email') email?: string) {
    if (this.config.isProduction || !this.config.get('DEV_MAILBOX_ENABLED')) throw new NotFoundException();
    const messages = await this.prisma.devMailboxMessage.findMany({
      where: email ? { to: email.toLowerCase() } : {},
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return { notice: 'DEVELOPMENT MAILBOX — no real email provider is configured', messages };
  }

  /** Called by the simulator to create a new unclaimed SIMULATED device. */
  @Post('simulator/provision')
  async provision(@Headers('x-simulator-key') key: string | undefined, @ZBody(z.object({ modelCode: z.enum(['SIM-AURA-PRO', 'SIM-BASIC', 'SIM-MINI']) })) body: { modelCode: string }) {
    if (this.config.isProduction || !this.config.get('SIMULATOR_ENABLED')) throw new NotFoundException();
    const expected = this.config.get('SIMULATOR_API_KEY') ?? '';
    const given = Buffer.from(key ?? '');
    if (!expected || given.length !== expected.length || !timingSafeEqual(given, Buffer.from(expected))) throw forbidden('Invalid simulator key');
    const model = await this.prisma.deviceModel.findFirstOrThrow({ where: { code: body.modelCode, simulated: true } });
    const prefix = { 'SIM-AURA-PRO': 'SIM-AP', 'SIM-BASIC': 'SIM-BA', 'SIM-MINI': 'SIM-MI' }[body.modelCode]!;
    const serialNumber = `${prefix}-${Date.now().toString(36).toUpperCase().slice(-6)}`;
    const claimCode = randomClaimCode();
    const mqttPassword = randomToken(18);
    const mqttUsername = `dev-${serialNumber.toLowerCase()}`;
    await this.prisma.provisionedDevice.create({
      data: { serialNumber, modelId: model.id, claimCodeHash: await hashSecret(claimCode), mqttUsername, mqttPasswordHash: await hashSecret(mqttPassword), aclSerials: [serialNumber], simulated: true },
    });
    await this.iot.refreshTopology();
    return { serialNumber, modelCode: body.modelCode, claimCode, mqttUsername, mqttPassword };
  }
}

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly iot: IotService,
  ) {}

  @Public()
  @Get()
  async health() {
    let database = false;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      database = true;
    } catch {
      database = false;
    }
    return { status: database ? 'ok' : 'degraded', database, mqttBroker: this.iot.brokerConnected, time: new Date().toISOString() };
  }
}
