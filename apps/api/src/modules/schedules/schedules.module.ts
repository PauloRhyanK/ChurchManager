import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { ScaleAutoService } from './scale-auto.service';
import { ScaleCatalogService } from './scale-catalog.service';
import { ScaleCheckinService } from './scale-checkin.service';
import { ScaleEventsService } from './scale-events.service';
import { ScaleGridService } from './scale-grid.service';
import { ScaleHealthService } from './scale-health.service';
import { ScaleHistoryService } from './scale-history.service';
import { ScaleMineService } from './scale-mine.service';
import { ScaleNotifyService } from './scale-notify.service';
import { ScalePublicService } from './scale-public.service';
import { ScaleReportsService } from './scale-reports.service';
import { ScaleSettingsService } from './scale-settings.service';
import { ScaleSwapsService } from './scale-swaps.service';
import { ScaleTeamsService } from './scale-teams.service';
import { ScaleTokensService } from './scale-tokens.service';
import { ScaleVolunteersService } from './scale-volunteers.service';
import { SchedulesController } from './schedules.controller';
import { SchedulesOpsController } from './schedules-ops.controller';
import { SchedulesPublicController } from './schedules-public.controller';

/**
 * Escalas de voluntários (permissão `SCHEDULES`).
 * Rotas reservadas: `admin/tenants/me/schedules/...`.
 *
 * Atenção: a raiz desse prefixo já é dos horários de culto (`modules/events/tenants-me-schedules.controller.ts`):
 * `GET` e `POST admin/tenants/me/schedules`, `PUT` e `DELETE admin/tenants/me/schedules/:id`. O model `Schedule`,
 * a tabela `schedules`, a relação `Tenant.schedules` e a classe `SchedulesService` (módulo events) também
 * já existem. As rotas de Escalas ficam em subcaminhos com nome (nunca na raiz nem em `/:id` direto) e os
 * models e services novos usam outros nomes.
 *
 * Casca criada na Onda 0 e já registrada no `app.module.ts`: os fluxos de Escalas só acrescentam
 * controllers e providers aqui.
 */
@Module({
  imports: [AuthModule, AccessModule],
  controllers: [SchedulesController, SchedulesOpsController, SchedulesPublicController],
  providers: [
    ScaleAutoService,
    ScaleCatalogService,
    ScaleCheckinService,
    ScaleHealthService,
    ScalePublicService,
    ScaleReportsService,
    ScaleSwapsService,
    ScaleTeamsService,
    ScaleTokensService,
    ScaleEventsService,
    ScaleGridService,
    ScaleHistoryService,
    ScaleMineService,
    ScaleNotifyService,
    ScaleSettingsService,
    ScaleVolunteersService,
  ],
  exports: [],
})
export class SchedulesModule {}
