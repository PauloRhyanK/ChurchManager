import { Module, forwardRef } from '@nestjs/common';
import { TenantsModule } from '../tenants/tenants.module';
import { AuthModule } from '../auth/auth.module';
import { AccessModule } from '../access/access.module';
import { EventsModule } from '../events/events.module';
import { MediaModule } from '../media/media.module';
import { LedgerBridgeModule } from '../ledger/bridge/ledger-bridge.module';
import { AsaasClient } from './asaas/asaas.client';
import { PayerProfilesService } from './payer-profiles.service';
import { PaymentIntentsService } from './payment-intents.service';
import { PaymentLinksGenerationService } from './payment-links-generation.service';
import { PaymentLinksOrchestratorService } from './payment-links-orchestrator.service';
import { PaymentLinkPresetsService } from './payment-link-presets.service';
import { PublicFinancialController } from './public-financial.controller';
import { AsaasWebhookController } from './asaas-webhook.controller';
import { AsaasWebhookService } from './asaas-webhook.service';
import { AsaasSubscriptionDurationSyncService } from './asaas-subscription-duration-sync.service';
import { AsaasSubscriptionStatusService } from './asaas-subscription-status.service';
import { CotasOverviewService } from './cotas-overview.service';
import { ContributorAccessService } from './contributor-access.service';
import { TenantsMeCotasController } from './tenants-me-cotas.controller';
import { TenantsMeLinkPresetsController } from './tenants-me-link-presets.controller';
import { TenantsMeEventsPaymentLinksController } from './tenants-me-events-payment-links.controller';

@Module({
  imports: [
    TenantsModule,
    AuthModule,
    AccessModule,
    forwardRef(() => EventsModule),
    forwardRef(() => MediaModule),
    LedgerBridgeModule,
  ],
  controllers: [
    PublicFinancialController,
    AsaasWebhookController,
    TenantsMeCotasController,
    TenantsMeLinkPresetsController,
    TenantsMeEventsPaymentLinksController,
  ],
  providers: [
    AsaasClient,
    PayerProfilesService,
    PaymentIntentsService,
    PaymentLinksGenerationService,
    PaymentLinksOrchestratorService,
    PaymentLinkPresetsService,
    AsaasWebhookService,
    AsaasSubscriptionDurationSyncService,
    AsaasSubscriptionStatusService,
    CotasOverviewService,
    ContributorAccessService,
  ],
  exports: [AsaasClient, PayerProfilesService],
})
export class FinancialModule {}
