import { Module } from '@nestjs/common';
import { AccessModule } from '../../access/access.module';
import { AuthModule } from '../../auth/auth.module';
import { LedgerCoreModule } from '../core/ledger-core.module';
import { LedgerReconciliationController } from './ledger-reconciliation.controller';
import { LedgerReconciliationService } from './ledger-reconciliation.service';

/** Financeiro 6: importação de extrato (OFX/CSV) e conciliação bancária. Usa os serviços exportados por `LedgerCoreModule`. */
@Module({
  imports: [AuthModule, AccessModule, LedgerCoreModule],
  controllers: [LedgerReconciliationController],
  providers: [LedgerReconciliationService],
})
export class LedgerReconciliationModule {}
