import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { CryptoService } from '../../common/crypto.service';
import { MembersFaceController } from './face/members-face.controller';
import { MembersFaceService } from './face/members-face.service';
import { MemberLookupGuard } from './members-access';
import { MembersConsentsService } from './members-consents.service';
import { MembersFamilyService } from './members-family.service';
import { MembersLookupController } from './members-lookup.controller';
import { MembersSettingsController } from './members-settings.controller';
import { MembersSettingsService } from './members-settings.service';
import { MembersTimelineService } from './members-timeline.service';
import { MembersController } from './members.controller';
import { MembersService } from './members.service';
import { MembersDuplicatesController } from './duplicates/members-duplicates.controller';
import { MembersDuplicatesService } from './duplicates/members-duplicates.service';
import { MembersImportController } from './import/members-import.controller';
import { MembersImportService } from './import/members-import.service';
import { MembersEventsController, MembersLinksController } from './links/members-links.controller';
import { MembersLinksService } from './links/members-links.service';
import { MembersReportsController } from './reports/members-reports.controller';
import { MembersReportsService } from './reports/members-reports.service';
import { LedgerTithesModule } from '../ledger/tithes/ledger-tithes.module';
import { TenantsModule } from '../tenants/tenants.module';
import { MemberAreaController } from './site/member-area.controller';
import { SiteAccountController, SiteRequestsController } from './site/site-requests.controller';
import { SiteChangeRequestsService } from './site/site-change-requests.service';
import { SiteConsentsService } from './site/site-consents.service';
import { SiteContributionsService } from './site/site-contributions.service';
import { SiteIdentityGuard } from './site/site-identity.guard';
import { SiteIdentityService } from './site/site-identity.service';
import { SiteLinkRequestsService } from './site/site-link-requests.service';
import { SiteLinkService } from './site/site-link.service';
import { SiteNotifier } from './site/site-notifier';
import { SiteProfileService } from './site/site-profile.service';
import { SiteRegistrationsService } from './site/site-registrations.service';

/**
 * Membros — ficha única das pessoas (permissão `MEMBERS`).
 * Rotas: `admin/tenants/me/members/...` e, para o servidor do site, `public/tenants/:slug/member-area/...`. A ordem dos controllers importa: `lookup`, `settings`
 * e `site-requests` vêm antes de `:id`.
 */
@Module({
  imports: [AuthModule, AccessModule, TenantsModule, LedgerTithesModule],
  controllers: [
    MembersLookupController,
    MembersSettingsController,
    MembersImportController,
    MembersDuplicatesController,
    MembersLinksController,
    MembersReportsController,
    MembersEventsController,
    MembersFaceController,
    MemberAreaController,
    SiteRequestsController,
    SiteAccountController,
    MembersController,
  ],
  providers: [
    MemberLookupGuard,
    MembersService,
    MembersTimelineService,
    MembersFamilyService,
    MembersConsentsService,
    MembersSettingsService,
    MembersImportService,
    MembersDuplicatesService,
    MembersLinksService,
    MembersReportsService,
    MembersFaceService,
    CryptoService,
    SiteIdentityService,
    SiteIdentityGuard,
    SiteNotifier,
    SiteLinkService,
    SiteLinkRequestsService,
    SiteProfileService,
    SiteChangeRequestsService,
    SiteConsentsService,
    SiteContributionsService,
    SiteRegistrationsService,
  ],
  // `TenantsModule` sai junto porque o `SiteIdentityGuard` é resolvido no módulo de quem o usa.
  exports: [MembersService, MembersConsentsService, MembersSettingsService, SiteIdentityService, SiteIdentityGuard, TenantsModule],
})
export class MembersModule {}
