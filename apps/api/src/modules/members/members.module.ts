import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';

/**
 * Membros — ficha única das pessoas (permissão `MEMBERS`).
 * Rotas reservadas: `admin/tenants/me/members/...`.
 * Casca criada na Onda 0 e já registrada no `app.module.ts`: os fluxos de Membros só acrescentam
 * controllers e providers aqui.
 */
@Module({
  imports: [AuthModule, AccessModule],
  controllers: [],
  providers: [],
  exports: [],
})
export class MembersModule {}
