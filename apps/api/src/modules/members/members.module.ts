import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AuthModule } from '../auth/auth.module';
import { MemberLookupGuard } from './members-access';
import { MembersConsentsService } from './members-consents.service';
import { MembersFamilyService } from './members-family.service';
import { MembersLookupController } from './members-lookup.controller';
import { MembersSettingsController } from './members-settings.controller';
import { MembersSettingsService } from './members-settings.service';
import { MembersTimelineService } from './members-timeline.service';
import { MembersController } from './members.controller';
import { MembersService } from './members.service';

/**
 * Membros — ficha única das pessoas (permissão `MEMBERS`).
 * Rotas: `admin/tenants/me/members/...`. A ordem dos controllers importa: `lookup` e `settings`
 * vêm antes de `:id`.
 */
@Module({
  imports: [AuthModule, AccessModule],
  controllers: [MembersLookupController, MembersSettingsController, MembersController],
  providers: [
    MemberLookupGuard,
    MembersService,
    MembersTimelineService,
    MembersFamilyService,
    MembersConsentsService,
    MembersSettingsService,
  ],
  exports: [MembersService],
})
export class MembersModule {}
