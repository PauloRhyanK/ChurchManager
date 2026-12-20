import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { PageQueryDto } from '../../common/pagination';
import { PermissionsGuard } from '../access/permissions.guard';
import { RequirePermission } from '../access/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../auth/current-user.decorator';
import { PrivateFileUploadInterceptor } from '../storage/private-file-upload.interceptor';
import {
  ChangeStatusDto,
  CreateConsentDto,
  CreateMemberDto,
  CreateRelationshipDto,
  CreateTimelineNoteDto,
  ListMembersQueryDto,
  ReplaceMinistriesDto,
  RevokeConsentDto,
  UpdateMemberDto,
  UserLinkDto,
} from './dto/member.dto';
import { canEditMembers, canEditUsers } from './members-access';
import { MembersConsentsService } from './members-consents.service';
import { MembersFamilyService } from './members-family.service';
import { MembersTimelineService } from './members-timeline.service';
import { MembersService } from './members.service';

const EDIT = () => RequirePermission(PermissionModule.MEMBERS, PermissionLevel.EDIT);
const actorOf = (u: AuthUser) => ({ id: u.userId });
const viewerOf = (u: AuthUser) => ({ canEdit: canEditMembers(u) });

@Controller('admin/tenants/me/members')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.MEMBERS, PermissionLevel.VIEW)
export class MembersController {
  constructor(
    private readonly members: MembersService,
    private readonly family: MembersFamilyService,
    private readonly timeline: MembersTimelineService,
    private readonly consents: MembersConsentsService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListMembersQueryDto) {
    return this.members.list(user.tenantId, q);
  }

  @Get('stats')
  stats(@CurrentUser() user: AuthUser) {
    return this.members.stats(user.tenantId);
  }

  @Post()
  @EDIT()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateMemberDto) {
    return this.members.create(user.tenantId, actorOf(user), dto, viewerOf(user));
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.getDetail(user.tenantId, id, viewerOf(user));
  }

  @Patch(':id')
  @EDIT()
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateMemberDto) {
    return this.members.update(user.tenantId, actorOf(user), id, dto, viewerOf(user));
  }

  @Post(':id/status')
  @EDIT()
  status(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ChangeStatusDto) {
    return this.members.changeStatus(user.tenantId, actorOf(user), id, dto, viewerOf(user));
  }

  @Post(':id/archive')
  @EDIT()
  archive(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.setArchived(user.tenantId, actorOf(user), id, true);
  }

  @Post(':id/restore')
  @EDIT()
  restore(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.setArchived(user.tenantId, actorOf(user), id, false);
  }

  // ----- foto -----

  @Post(':id/photo')
  @EDIT()
  @UseInterceptors(PrivateFileUploadInterceptor)
  setPhoto(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.members.setPhoto(user.tenantId, actorOf(user), id, file?.buffer);
  }

  @Delete(':id/photo')
  @EDIT()
  removePhoto(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.members.removePhoto(user.tenantId, actorOf(user), id);
  }

  // ----- família -----

  @Get(':id/relationships')
  async relationships(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const d = await this.members.getDetail(user.tenantId, id, viewerOf(user));
    return { items: d.relationships };
  }

  @Post(':id/relationships')
  @EDIT()
  addRelationship(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateRelationshipDto) {
    return this.family.addRelationship(user.tenantId, actorOf(user), id, dto);
  }

  @Delete(':id/relationships/:relId')
  @EDIT()
  removeRelationship(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('relId', ParseUUIDPipe) relId: string,
  ) {
    return this.family.removeRelationship(user.tenantId, actorOf(user), id, relId);
  }

  // ----- ministérios -----

  @Put(':id/ministries')
  @EDIT()
  replaceMinistries(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReplaceMinistriesDto) {
    return this.family.replaceMinistries(user.tenantId, actorOf(user), id, dto);
  }

  // ----- linha do tempo -----

  @Get(':id/timeline')
  timelineList(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: PageQueryDto) {
    return this.timeline.list(user.tenantId, id, q);
  }

  @Post(':id/timeline')
  @EDIT()
  timelineAdd(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateTimelineNoteDto) {
    return this.timeline.addNote(user.tenantId, actorOf(user), id, dto);
  }

  // ----- consentimentos -----

  @Get(':id/consents')
  consentsList(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.consents.list(user.tenantId, id);
  }

  @Post(':id/consents')
  @EDIT()
  consentGrant(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateConsentDto) {
    return this.consents.grant(user.tenantId, actorOf(user), id, dto);
  }

  @Post(':id/consents/:cid/revoke')
  @EDIT()
  consentRevoke(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('cid', ParseUUIDPipe) cid: string,
    @Body() dto: RevokeConsentDto,
  ) {
    return this.consents.revoke(user.tenantId, actorOf(user), id, cid, dto.reason);
  }

  // ----- usuário do painel -----

  @Put(':id/user-link')
  @EDIT()
  userLink(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UserLinkDto) {
    if (!canEditUsers(user)) {
      throw new ForbiddenException('Ligar um usuário exige também a permissão de editar usuários.');
    }
    return this.family.setUserLink(user.tenantId, actorOf(user), id, dto.adminUserId ?? null);
  }
}
