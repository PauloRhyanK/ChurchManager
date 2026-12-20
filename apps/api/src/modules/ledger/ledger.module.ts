import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';

/**
 * Livro-caixa do Financeiro (permissões `FINANCIAL` e `FINANCIAL_ADMIN`). As cotas Asaas continuam em `modules/financial`.
 * Rotas reservadas: `admin/tenants/me/ledger/...`.
 * Casca criada na Onda 0 e já registrada no `app.module.ts`: os fluxos de Financeiro só acrescentam
 * controllers e providers aqui.
 */
@Module({
  imports: [AuthModule, AccessModule],
  controllers: [],
  providers: [],
  exports: [],
})
export class LedgerModule {}
