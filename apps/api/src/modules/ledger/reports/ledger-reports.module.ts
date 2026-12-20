import { Module } from '@nestjs/common';
import { AccessModule } from '../../access/access.module';
import { AuthModule } from '../../auth/auth.module';
import { LedgerCoreModule } from '../core/ledger-core.module';
import { LedgerReportsController } from './ledger-reports.controller';
import { LedgerReportsService } from './ledger-reports.service';

/** Financeiro 2: visão geral e relatórios. Usa os serviços exportados por `LedgerCoreModule`. */
@Module({
  imports: [AuthModule, AccessModule, LedgerCoreModule],
  controllers: [LedgerReportsController],
  providers: [LedgerReportsService],
})
export class LedgerReportsModule {}
