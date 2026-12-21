import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { LedgerCoreModule } from '../ledger/core/ledger-core.module';
import { MembersModule } from '../members/members.module';
import { TenantsModule } from '../tenants/tenants.module';
import { CellsCommonService } from './cells-common.service';
import { CellsConsolidationService } from './cells-consolidation.service';
import { CellsExtraController } from './cells-extra.controller';
import { CellsMeetingsService } from './cells-meetings.service';
import { CellsOfferingService } from './cells-offering.service';
import { CellsPlanningService } from './cells-planning.service';
import { CellsPublicController } from './cells-public.controller';
import { CellsPublicService } from './cells-public.service';
import { CellsScopeService } from './cells-scope.service';
import { CellsStructureController } from './cells-structure.controller';
import { CellsStructureService } from './cells-structure.service';
import { CellsSupervisionService } from './cells-supervision.service';
import { CellsController } from './cells.controller';
import { CellsService } from './cells.service';

/**
 * Células e pequenos grupos (permissão `CELLS`).
 * Rotas: `admin/tenants/me/cells/...`. A ordem dos controllers importa: estrutura/lições/opções
 * vêm antes de `:id`.
 */
@Module({
  imports: [AuthModule, AccessModule, MembersModule, LedgerCoreModule, TenantsModule],
  controllers: [CellsStructureController, CellsExtraController, CellsController, CellsPublicController],
  providers: [
    CellsScopeService,
    CellsCommonService,
    CellsStructureService,
    CellsService,
    CellsMeetingsService,
    CellsPlanningService,
    CellsConsolidationService,
    CellsSupervisionService,
    CellsOfferingService,
    CellsPublicService,
  ],
  exports: [CellsScopeService],
})
export class CellsModule {}
