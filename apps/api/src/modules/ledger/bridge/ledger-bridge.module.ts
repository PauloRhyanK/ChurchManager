import { Module } from '@nestjs/common';
import { AccessModule } from '../../access/access.module';
import { AuthModule } from '../../auth/auth.module';
import { LedgerCoreModule } from '../core/ledger-core.module';
import { AsaasLedgerBridgeController } from './asaas-ledger-bridge.controller';
import { AsaasLedgerBridgeService } from './asaas-ledger-bridge.service';

/**
 * Ponte Asaas → livro-caixa (Financeiro 5). `AsaasLedgerBridgeService` é chamado pelo webhook
 * do módulo `financial` depois do commit e nunca rejeita.
 */
@Module({
  imports: [AuthModule, AccessModule, LedgerCoreModule],
  controllers: [AsaasLedgerBridgeController],
  providers: [AsaasLedgerBridgeService],
  exports: [AsaasLedgerBridgeService],
})
export class LedgerBridgeModule {}
