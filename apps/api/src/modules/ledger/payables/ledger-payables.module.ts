import { Module } from '@nestjs/common';
import { AccessModule } from '../../access/access.module';
import { AuthModule } from '../../auth/auth.module';
import { LedgerCoreModule } from '../core/ledger-core.module';
import { LedgerPayablesController } from './ledger-payables.controller';
import { LedgerPayablesService } from './ledger-payables.service';
import { LedgerPeriodClosesService } from './ledger-period-closes.service';

/** A pagar e a receber (agenda), aprovação de despesa e fechamento de período (Financeiro 4). */
@Module({
  imports: [AuthModule, AccessModule, LedgerCoreModule],
  controllers: [LedgerPayablesController],
  providers: [LedgerPayablesService, LedgerPeriodClosesService],
  exports: [],
})
export class LedgerPayablesModule {}
