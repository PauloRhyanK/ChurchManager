import { Module } from '@nestjs/common';
import { AccessModule } from '../../access/access.module';
import { AuthModule } from '../../auth/auth.module';
import { LedgerCoreModule } from '../core/ledger-core.module';

/** Casca vazia: o fluxo responsável acrescenta controllers e providers aqui. Usa os serviços exportados por `LedgerCoreModule`. */
@Module({
  imports: [AuthModule, AccessModule, LedgerCoreModule],
  controllers: [],
  providers: [],
  exports: [],
})
export class LedgerReconciliationModule {}
