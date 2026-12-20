import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { LedgerCoreModule } from './core/ledger-core.module';
import { LedgerReportsModule } from './reports/ledger-reports.module';
import { LedgerTithesModule } from './tithes/ledger-tithes.module';
import { LedgerPayablesModule } from './payables/ledger-payables.module';
import { LedgerBridgeModule } from './bridge/ledger-bridge.module';
import { LedgerReconciliationModule } from './reconciliation/ledger-reconciliation.module';
import { LedgerBudgetModule } from './budget/ledger-budget.module';

/**
 * Livro-caixa do Financeiro (permissões `FINANCIAL` e `FINANCIAL_ADMIN`). As cotas Asaas continuam em `modules/financial`.
 * Rotas: `admin/tenants/me/ledger/...`. Um submódulo por fluxo: `core` (Financeiro 1), `reports` (2), `tithes` (3),
 * `payables` (4), `bridge` (5), `reconciliation` e `budget` (6).
 */
@Module({
  imports: [
    AuthModule,
    AccessModule,
    LedgerCoreModule,
    LedgerReportsModule,
    LedgerTithesModule,
    LedgerPayablesModule,
    LedgerBridgeModule,
    LedgerReconciliationModule,
    LedgerBudgetModule,
  ],
  exports: [LedgerCoreModule],
})
export class LedgerModule {}
