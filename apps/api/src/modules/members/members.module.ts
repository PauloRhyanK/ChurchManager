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

/**
 * Membros — ficha única das pessoas (permissão `MEMBERS`).
 * Rotas: `admin/tenants/me/members/...`. A ordem dos controllers importa: `lookup` e `settings`
 * vêm antes de `:id`.
 */
@Module({
  imports: [AuthModule, AccessModule],
  controllers: [
    MembersLookupController,
    MembersSettingsController,
    MembersImportController,
    MembersDuplicatesController,
    MembersLinksController,
    MembersReportsController,
    MembersEventsController,
    MembersFaceController,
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
  ],
  exports: [MembersService],
})
export class MembersModule {}
