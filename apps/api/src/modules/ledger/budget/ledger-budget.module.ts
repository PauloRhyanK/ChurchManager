import { Module } from '@nestjs/common';
import { AccessModule } from '../../access/access.module';
import { AuthModule } from '../../auth/auth.module';
import { LedgerCoreModule } from '../core/ledger-core.module';
import { LedgerBudgetController } from './ledger-budget.controller';
import { LedgerBudgetService } from './ledger-budget.service';
import { LedgerRemittanceService } from './ledger-remittance.service';

/** Financeiro 6: orçamento anual, acompanhamento e repasse para a sede. Usa os serviços exportados por `LedgerCoreModule`. */
@Module({
  imports: [AuthModule, AccessModule, LedgerCoreModule],
  controllers: [LedgerBudgetController],
  providers: [LedgerBudgetService, LedgerRemittanceService],
})
export class LedgerBudgetModule {}
