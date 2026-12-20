import { Global, Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { AuditLogsController } from './audit-logs.controller';
import { AuditService } from './audit.service';

/** Global: qualquer módulo injeta `AuditService` sem importar este módulo. */
@Global()
@Module({
  imports: [AuthModule, AccessModule],
  controllers: [AuditLogsController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
