import { Module } from '@nestjs/common';
import { AccessModule } from '../../access/access.module';
import { AuthModule } from '../../auth/auth.module';
import { LedgerCoreModule } from '../core/ledger-core.module';
import { LedgerCashCountsController } from './ledger-cash-counts.controller';
import { LedgerCashCountsService } from './ledger-cash-counts.service';
import { LedgerTithesController } from './ledger-tithes.controller';
import { LedgerTithesService } from './ledger-tithes.service';

/** Dízimos, ofertas e contagem de culto (Financeiro 3). Usa os serviços exportados por `LedgerCoreModule`. */
@Module({
  imports: [AuthModule, AccessModule, LedgerCoreModule],
  controllers: [LedgerTithesController, LedgerCashCountsController],
  providers: [LedgerTithesService, LedgerCashCountsService],
  exports: [LedgerTithesService],
})
export class LedgerTithesModule {}
