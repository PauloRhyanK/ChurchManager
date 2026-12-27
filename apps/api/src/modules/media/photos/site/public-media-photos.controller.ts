import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { ParticipantSecretGuard } from '../../../events/participant-secret.guard';
import { ReadyMember, type ReadySiteIdentity, type SiteIdentity, SiteIdentityParam } from '../../../members/site/site-identity';
import { SiteIdentityGuard } from '../../../members/site/site-identity.guard';
import { perPerson } from '../../../members/site/site-throttle';
import { MediaPhotoOrdersService } from '../offer/media-photo-orders.service';
import { CreatePhotoOrderDto, DownloadDto, RemovalRequestDto, SiteEnrollmentDto } from './dto/site-photos.dto';
import { FacePhotoUploadInterceptor } from './face-photo-upload.interceptor';
import { SiteEnrollmentService } from './site-enrollment.service';
import { SitePhotosService } from './site-photos.service';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Minhas fotos (contrato em `docs/api/media-photos-contract.md`). Só o servidor do site chama. Nenhuma
 * rota recebe id de ficha: ela vem sempre da identidade.
 */
@Controller('public/tenants/:slug/media/photos')
@SkipThrottle({ links: true, platform: true })
@Throttle(perPerson(120, MINUTE))
@UseGuards(ParticipantSecretGuard, SiteIdentityGuard)
export class PublicMediaPhotosController {
  constructor(
    private readonly photos: SitePhotosService,
    private readonly orders: MediaPhotoOrdersService,
    private readonly enrollments: SiteEnrollmentService,
  ) {}

  @Get('me')
  me(@SiteIdentityParam() who: SiteIdentity) {
    return this.photos.me(who);
  }

  @Post('me/enrollment')
  @Throttle(perPerson(5, HOUR))
  @UseInterceptors(FacePhotoUploadInterceptor)
  createEnrollment(@ReadyMember() who: ReadySiteIdentity, @Body() dto: SiteEnrollmentDto, @UploadedFile() file?: { buffer: Buffer }) {
    return this.enrollments.create(who, { termVersion: dto.termVersion, birthDate: dto.birthDate, file: file?.buffer });
  }

  @Delete('me/enrollment')
  deleteEnrollment(@ReadyMember() who: ReadySiteIdentity) {
    return this.enrollments.remove(who);
  }

  @Get('me/albums/:albumId')
  album(@ReadyMember() who: ReadySiteIdentity, @Param('albumId', ParseUUIDPipe) albumId: string) {
    return this.photos.album(who, albumId);
  }

  @Post('me/albums/:albumId/photos/:photoId/not-me')
  @HttpCode(200)
  notMe(
    @ReadyMember() who: ReadySiteIdentity,
    @Param('albumId', ParseUUIDPipe) albumId: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
  ) {
    return this.photos.notMe(who, albumId, photoId);
  }

  @Post('me/albums/:albumId/photos/:photoId/removal-request')
  @HttpCode(200)
  @Throttle(perPerson(10, DAY))
  requestRemoval(
    @ReadyMember() who: ReadySiteIdentity,
    @Param('albumId', ParseUUIDPipe) albumId: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
    @Body() dto: RemovalRequestDto,
  ) {
    return this.photos.requestRemoval(who, albumId, photoId, dto.note);
  }

  @Post('me/albums/:albumId/orders')
  @Throttle(perPerson(6, MINUTE))
  createOrder(@ReadyMember() who: ReadySiteIdentity, @Param('albumId', ParseUUIDPipe) albumId: string, @Body() dto: CreatePhotoOrderDto) {
    return this.orders.create(who, albumId, dto);
  }

  @Get('me/orders/:orderId')
  orderStatus(@ReadyMember() who: ReadySiteIdentity, @Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.orders.getStatus(who, orderId);
  }

  @Post('me/albums/:albumId/downloads')
  @HttpCode(200)
  download(@ReadyMember() who: ReadySiteIdentity, @Param('albumId', ParseUUIDPipe) albumId: string, @Body() dto: DownloadDto) {
    return this.photos.download(who, albumId, dto.photoId);
  }

  @Post('me/albums/:albumId/zip')
  @HttpCode(200)
  zip(@ReadyMember() who: ReadySiteIdentity, @Param('albumId', ParseUUIDPipe) albumId: string) {
    return this.photos.zip(who, albumId);
  }
}
