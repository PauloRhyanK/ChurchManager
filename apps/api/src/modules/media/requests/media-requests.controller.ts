import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SkipThrottle } from '@nestjs/throttler';
import { PermissionLevel, PermissionModule } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { CurrentUser } from '../../auth/current-user.decorator';
import { MediaAccessGuard } from '../access/media-access.guard';
import { RequireMediaAccess } from '../access/require-media-access.decorator';
import {
  AcceptRequestDto,
  ListRequestsQueryDto,
  MessageDto,
  RejectRequestDto,
  RequestBodyDto,
  RequestInfoDto,
  UpdateRequestDto,
} from './media-requests.dto';
import { MediaRequestAcceptService } from './media-request-accept.service';
import { MediaRequestsService } from './media-requests.service';
import { PublicBriefingService } from './public-briefing.service';

const ADMIN_VIEW = { module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.VIEW };
const ADMIN_EDIT = { module: PermissionModule.MEDIA_ADMIN, level: PermissionLevel.EDIT };

/** Triagem dos pedidos pela coordenação: leitura com `MEDIA_ADMIN` `VIEW`, escrita com `EDIT`. */
@Controller('admin/tenants/me/media/requests')
@SkipThrottle({ links: true, platform: true })
@UseGuards(AuthGuard('jwt'), MediaAccessGuard)
@RequireMediaAccess(ADMIN_VIEW)
export class MediaRequestsController {
  constructor(
    private readonly requests: MediaRequestsService,
    private readonly briefing: PublicBriefingService,
    private readonly accepting: MediaRequestAcceptService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: ListRequestsQueryDto) {
    return this.requests.list(user.tenantId, query);
  }

  /** `stats` e `form` antes de `:id`: nunca caem na rota do pedido. */
  @Get('stats')
  stats(@CurrentUser() user: AuthUser) {
    return this.requests.stats(user.tenantId);
  }

  @Get('form')
  form(@CurrentUser() user: AuthUser) {
    return this.briefing.getPanelForm(user.tenantId);
  }

  /** O detalhe leva o link do pedido: nada de cache. */
  @Get(':id')
  @Header('Cache-Control', 'no-store')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.requests.getDetail(user, id);
  }

  @Post()
  @RequireMediaAccess(ADMIN_EDIT)
  create(@CurrentUser() user: AuthUser, @Body() dto: RequestBodyDto) {
    return this.requests.createFromPanel(user, dto);
  }

  @Patch(':id')
  @RequireMediaAccess(ADMIN_EDIT)
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRequestDto) {
    return this.requests.patch(user, id, dto);
  }

  @Post(':id/request-info')
  @RequireMediaAccess(ADMIN_EDIT)
  requestInfo(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RequestInfoDto) {
    return this.requests.requestInfo(user, id, dto);
  }

  @Post(':id/messages')
  @RequireMediaAccess(ADMIN_EDIT)
  message(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MessageDto) {
    return this.requests.postTeamMessage(user, id, dto);
  }

  @Post(':id/reject')
  @RequireMediaAccess(ADMIN_EDIT)
  reject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectRequestDto) {
    return this.requests.reject(user, id, dto);
  }

  @Post(':id/accept')
  @RequireMediaAccess(ADMIN_EDIT)
  accept(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AcceptRequestDto) {
    return this.accepting.accept(user, id, dto);
  }
}
