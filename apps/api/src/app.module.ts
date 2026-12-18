import { Module, type INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { loadConfig } from '@scent/config';
import { AllExceptionsFilter, ConfigService, PrismaService } from './common/core';
import { AccessService, JwtAuthGuard, OrgGuard } from './common/access';
import { AuditController, AuditService } from './audit/audit';
import { AuthController, AuthService, MailService, UsersController } from './auth/auth';
import { InvitationsController, OrganizationsController, OrganizationsService } from './organizations/organizations';
import { LocationsController } from './locations/locations';
import { RealtimeGateway } from './realtime/realtime.gateway';
import { NotificationsController, NotificationsService } from './notifications/notifications';
import { CommandEngine } from './device-commands/command-engine';
import { IotService } from './iot/iot.service';
import { CommandsController, DevicesController, DevicesService } from './devices/devices';
import { DeviceGroupsController } from './device-groups/device-groups';
import { ScheduleTargets, SchedulerService, SchedulesController } from './schedules/schedules';
import { FragranceController } from './fragrance/fragrance';
import { MaintenanceController, MaintenanceReminderService } from './maintenance/maintenance';
import { IntegrationsController } from './integrations/integrations';
import { AnalyticsController, AnalyticsService } from './analytics/analytics';
import { AutomationController, AutomationService } from './automation/automation';
import { DevController, HealthController } from './dev/dev';

const cfg = loadConfig();

/**
 * Modular monolith: one deployable with feature folders. Guards run in order:
 * rate limit → JWT authentication → organization membership + permissions.
 */
@Module({
  imports: [
    JwtModule.register({ secret: cfg.JWT_ACCESS_SECRET, signOptions: { expiresIn: cfg.JWT_ACCESS_TTL_SECONDS } }),
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: cfg.RATE_LIMIT_PER_MINUTE }],
      // Test harness only: functional suites disable throttling; the rate-limit test re-enables it.
      skipIf: () => cfg.NODE_ENV === 'test' && process.env.THROTTLE_DISABLED === 'true',
    }),
  ],
  controllers: [
    AuthController, UsersController, OrganizationsController, InvitationsController, LocationsController, DevicesController,
    CommandsController, DeviceGroupsController, SchedulesController, FragranceController, MaintenanceController, NotificationsController,
    AnalyticsController, IntegrationsController, AutomationController, AuditController, DevController, HealthController,
  ],
  providers: [
    ConfigService, PrismaService, AccessService, AuditService, MailService, AuthService, OrganizationsService, RealtimeGateway,
    NotificationsService, CommandEngine, IotService, DevicesService, ScheduleTargets, SchedulerService, MaintenanceReminderService,
    AnalyticsService, AutomationService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: OrgGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}

export function configureApp(app: INestApplication) {
  app.setGlobalPrefix('api/v1');
  app.use(helmet());
  app.enableCors({ origin: true, credentials: false });
  app.enableShutdownHooks();
  const doc = new DocumentBuilder()
    .setTitle('Universal Scent Management Platform API')
    .setDescription('REST API. Authenticate with a bearer token; organization-scoped routes require the X-Organization-Id header. Realtime: socket.io at /realtime.')
    .setVersion('0.1.0')
    .addBearerAuth()
    .addGlobalParameters({ name: 'X-Organization-Id', in: 'header', required: false, description: 'Active organization id' })
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, doc));
  return app;
}
