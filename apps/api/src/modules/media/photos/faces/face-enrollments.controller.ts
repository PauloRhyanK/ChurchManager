import {
  Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../../auth/auth-user';
import { CurrentUser } from '../../../auth/current-user.decorator';
import { PrivateFileUploadInterceptor } from '../../../storage/private-file-upload.interceptor';
import { CreateFaceEnrollmentDto, ListFaceEnrollmentsQueryDto, LookupPeopleQueryDto, RejectEnrollmentDto, RevokeFaceEnrollmentDto } from './dto/faces.dto';
import { FaceEnrollmentReviewService } from '../site/face-enrollment-review.service';
import { FaceEnrollmentsService } from './face-enrollments.service';
import { FacesAccess, FacesAccessGuard } from './faces-access';

/** Quem ativou "Encontrar minhas fotos". */
@Controller('admin/tenants/me/media')
@SkipThrottle({ links: true, platform: true })
@Throttle({ public: { limit: 600, ttl: 60_000 } })
@UseGuards(AuthGuard('jwt'), FacesAccessGuard)
export class FaceEnrollmentsController {
  constructor(
    private readonly enrollments: FaceEnrollmentsService,
    private readonly review: FaceEnrollmentReviewService,
  ) {}

  @Get('face-engine')
  @FacesAccess('read')
  engine() {
    return this.enrollments.engineInfo();
  }

  @Get('face-term')
  @FacesAccess('read')
  term(@CurrentUser() user: AuthUser) {
    return this.enrollments.term(user.tenantId);
  }

  @Get('people/lookup')
  @FacesAccess('read')
  lookup(@CurrentUser() user: AuthUser, @Query() q: LookupPeopleQueryDto) {
    return this.enrollments.lookup(user.tenantId, q.q);
  }

  @Get('face-enrollments')
  @FacesAccess('read')
  list(@CurrentUser() user: AuthUser, @Query() q: ListFaceEnrollmentsQueryDto) {
    return this.enrollments.list(user.tenantId, q);
  }

  @Post('face-enrollments')
  @FacesAccess('write')
  @UseInterceptors(PrivateFileUploadInterceptor)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateFaceEnrollmentDto, @UploadedFile() file?: { buffer: Buffer }) {
    return this.enrollments.create(user.tenantId, { id: user.userId }, { ...dto, file: file?.buffer });
  }

  @Get('face-enrollments/:id')
  @FacesAccess('read')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.enrollments.get(user.tenantId, id);
  }

  @Post('face-enrollments/:id/photo')
  @HttpCode(200)
  @FacesAccess('write')
  @UseInterceptors(PrivateFileUploadInterceptor)
  replacePhoto(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: { buffer: Buffer }) {
    return this.enrollments.replacePhoto(user.tenantId, { id: user.userId }, id, file?.buffer);
  }

  @Post('face-enrollments/:id/approve')
  @HttpCode(200)
  @FacesAccess('write')
  async approve(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.review.approve(user, id);
    return this.enrollments.get(user.tenantId, id);
  }

  @Post('face-enrollments/:id/reject')
  @HttpCode(200)
  @FacesAccess('write')
  async reject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectEnrollmentDto) {
    await this.review.reject(user, id, dto.reason);
    return this.enrollments.get(user.tenantId, id);
  }

  @Post('face-enrollments/:id/revoke')
  @HttpCode(200)
  @FacesAccess('coordinator')
  revoke(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RevokeFaceEnrollmentDto) {
    return this.enrollments.revoke(user.tenantId, { id: user.userId }, id, dto.reason);
  }
}
