import { existsSync } from 'fs';
import { join } from 'path';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { SentryGlobalFilter, SentryModule } from '@sentry/nestjs/setup';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { DynamicCorsMiddleware } from './common/dynamic-cors.middleware';
import { PrismaModule } from './prisma/prisma.module';
import { TenantsModule } from './modules/tenants/tenants.module';
import { FinancialModule } from './modules/financial/financial.module';
import { EventsModule } from './modules/events/events.module';
import { SiteModule } from './modules/site/site.module';
import { ProjectionModule } from './modules/projection/projection.module';
import { AuthModule } from './modules/auth/auth.module';
import { AccessModule } from './modules/access/access.module';
import { HealthModule } from './health/health.module';
import { StorageModule } from './modules/storage/storage.module';
import { MailModule } from './modules/mail/mail.module';
import { RequestLoggingInterceptor } from './common/request-logging.interceptor';
import { ChurchModule } from './modules/church/church.module';
import { WorshipModule } from './modules/worship/worship.module';
import { SermonsModule } from './modules/sermons/sermons.module';
import { AuditModule } from './modules/audit/audit.module';
import { MembersModule } from './modules/members/members.module';
import { LedgerModule } from './modules/ledger/ledger.module';
import { SchedulesModule } from './modules/schedules/schedules.module';
import { CellsModule } from './modules/cells/cells.module';
import { MediaModule } from './modules/media/media.module';

@Module({
  imports: [
    // Sem SENTRY_DSN o SDK não é iniciado e o módulo/filtro não enviam nada.
    SentryModule.forRoot(),
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [
        join(__dirname, '../../../.env'),
        join(__dirname, '../.env'),
      ].filter(existsSync),
      validate: (env) => {
        const key = env.ENCRYPTION_KEY as string | undefined;
        if (!key || !/^[0-9a-fA-F]{64}$/.test(key)) {
          throw new Error(
            'ENCRYPTION_KEY inválida ou ausente (esperado hex com 64 caracteres)',
          );
        }
        const jwt = env.JWT_SECRET as string | undefined;
        if (!jwt || jwt.length < 32) {
          throw new Error(
            'JWT_SECRET ausente ou fraca (mínimo 32 caracteres recomendado)',
          );
        }
        return env;
      },
    }),
    ThrottlerModule.forRoot([
      {
        name: 'public',
        ttl: 60_000,
        limit: 30,
      },
      {
        name: 'links',
        ttl: 60_000,
        limit: 20,
      },
      {
        name: 'platform',
        ttl: 60_000,
        limit: 10,
      },
    ]),
    PrismaModule,
    MailModule,
    HealthModule,
    AuthModule,
    AccessModule,
    TenantsModule,
    FinancialModule,
    EventsModule,
    SiteModule,
    ProjectionModule,
    StorageModule,
    ChurchModule,
    WorshipModule,
    SermonsModule,
    AuditModule,
    // Gestão da igreja (Onda 0): cascas já registradas; cada fluxo só mexe na própria pasta.
    MembersModule,
    LedgerModule,
    SchedulesModule,
    CellsModule,
    MediaModule,
  ],
  providers: [
    // Reporta só o que não é HttpException (erros inesperados); a resposta
    // ao cliente continua a mesma do filtro padrão do Nest.
    {
      provide: APP_FILTER,
      useClass: SentryGlobalFilter,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: RequestLoggingInterceptor,
    },
    DynamicCorsMiddleware,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(DynamicCorsMiddleware).forRoutes('*');
  }
}
