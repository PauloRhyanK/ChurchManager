import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import { FilesInterceptor } from '@nestjs/platform-express';
import { PermissionsGuard } from '../../access/permissions.guard';
import { RequirePermission } from '../../access/require-permission.decorator';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { PrivateFileUploadInterceptor } from '../../storage/private-file-upload.interceptor';
import { canEditMembers } from '../members-access';
import { EnrollFaceDto, FaceConsentDto, IdentifyFaceDto, RecordFaceUseDto } from './members-face.dto';
import { MembersFaceService } from './members-face.service';

const EDIT = () => RequirePermission(PermissionModule.MEMBERS, PermissionLevel.EDIT);
const actorOf = (u: AuthUser) => ({ id: u.userId });

/** Cada foto de amostra: JPEG até 5 MB (o storage confere pelos bytes). */
const SamplesInterceptor = FilesInterceptor('samples', 5, { limits: { fileSize: 5 * 1024 * 1024, files: 5 } });

/**
 * Dados faciais (Membros 3). Deve vir antes de `MembersController`: `face/identify` não pode cair em `:id/...`.
 */
@Controller('admin/tenants/me/members')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), PermissionsGuard)
@RequirePermission(PermissionModule.MEMBERS, PermissionLevel.VIEW)
export class MembersFaceController {
  constructor(private readonly face: MembersFaceService) {}

  @Post('face/identify')
  @EDIT()
  identify(@CurrentUser() user: AuthUser, @Body() dto: IdentifyFaceDto) {
    return this.face.identify(user.tenantId, dto);
  }

  @Post('face/use')
  @EDIT()
  use(@CurrentUser() user: AuthUser, @Body() dto: RecordFaceUseDto) {
    return this.face.recordUse(user.tenantId, actorOf(user), dto);
  }

  @Get(':id/face')
  status(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.face.status(user.tenantId, id, canEditMembers(user));
  }

  @Post(':id/face/consent')
  @EDIT()
  @UseInterceptors(PrivateFileUploadInterceptor)
  consent(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FaceConsentDto,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.face.grantConsent(user.tenantId, actorOf(user), id, dto, file?.buffer);
  }

  @Post(':id/face')
  @EDIT()
  @UseInterceptors(SamplesInterceptor)
  enroll(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EnrollFaceDto,
    @UploadedFiles() files: { buffer: Buffer }[] = [],
  ) {
    return this.face.enroll(user.tenantId, actorOf(user), id, dto, files ?? []);
  }

  @Delete(':id/face')
  @EDIT()
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.face.remove(user.tenantId, actorOf(user), id);
  }
}
