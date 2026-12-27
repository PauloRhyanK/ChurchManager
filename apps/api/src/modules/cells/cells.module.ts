import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { MembersModule } from '../members/members.module';
import { CellsCommonService } from './cells-common.service';
import { CellsMeetingsService } from './cells-meetings.service';
import { CellsScopeService } from './cells-scope.service';
import { CellsStructureController } from './cells-structure.controller';
import { CellsStructureService } from './cells-structure.service';
import { CellsController } from './cells.controller';
import { CellsService } from './cells.service';

/**
 * Células e pequenos grupos (permissão `CELLS`).
 * Rotas: `admin/tenants/me/cells/...`. A ordem dos controllers importa: estrutura/lições/opções
 * vêm antes de `:id`.
 */
@Module({
  imports: [AuthModule, AccessModule, MembersModule],
  controllers: [CellsStructureController, CellsController],
  providers: [
    CellsScopeService,
    CellsCommonService,
    CellsStructureService,
    CellsService,
    CellsMeetingsService,
  ],
  exports: [CellsScopeService],
})
export class CellsModule {}
