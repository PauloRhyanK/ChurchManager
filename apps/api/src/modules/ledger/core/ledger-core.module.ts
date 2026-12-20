import { Module } from '@nestjs/common';
import { AccessModule } from '../../access/access.module';
import { AuthModule } from '../../auth/auth.module';
import { LedgerAccountsService } from './ledger-accounts.service';
import { LedgerAttachmentsService } from './ledger-attachments.service';
import { LedgerCatalogService } from './ledger-catalog.service';
import { LedgerCategoriesService } from './ledger-categories.service';
import { LedgerEntriesController } from './ledger-entries.controller';
import { LedgerEntriesService } from './ledger-entries.service';
import { LedgerPeriodService } from './ledger-period.service';
import { LedgerSettingsService } from './ledger-settings.service';
import { LedgerStructureController } from './ledger-structure.controller';

/**
 * Núcleo do livro-caixa (Financeiro 1). Os serviços exportados são a porta dos outros fluxos:
 * lançamentos (`createSystemEntry`), saldos, checagem de período fechado, categorias e configurações.
 */
@Module({
  imports: [AuthModule, AccessModule],
  controllers: [LedgerStructureController, LedgerEntriesController],
  providers: [
    LedgerAccountsService,
    LedgerAttachmentsService,
    LedgerCatalogService,
    LedgerCategoriesService,
    LedgerEntriesService,
    LedgerPeriodService,
    LedgerSettingsService,
  ],
  exports: [
    LedgerAccountsService,
    LedgerCategoriesService,
    LedgerEntriesService,
    LedgerPeriodService,
    LedgerSettingsService,
  ],
})
export class LedgerCoreModule {}
