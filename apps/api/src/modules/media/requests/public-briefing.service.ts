import { Injectable, InternalServerErrorException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { MediaChannel, type MediaPieceType, type Tenant } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  DEFAULT_EVENT_TIMEZONE,
  formatDateOnly,
  formatTimeOnly,
  startOfTodayInTimeZone,
} from '../../events/event-format.util';
import type { PieceTypeQuestion } from '../settings/media-piece-type-defaults';
import { MediaPieceTypesService } from '../settings/media-piece-types.service';
import { MediaWorkflowSettingsService } from '../settings/media-workflow-settings.service';
import { findMediaFileType } from '../upload/media-file-types';
import { MediaUploadService } from '../upload/media-upload.service';
import type { MediaUploadContext } from '../upload/media-upload.types';
import type { BriefingUploadDto, FormTokenDto, SubmitBriefingDto } from './media-requests.dto';
import { MediaRequestsService } from './media-requests.service';
import { REQUEST_LIMITS } from './request-rules';
import { MediaFormTokenService } from './request-tokens';

/** O que as rotas públicas sabem da igreja (de `TenantsService.findBySlugOrThrow`). */
export type PublicTenant = Pick<Tenant, 'id' | 'slug' | 'name'>;

/** JSON de `GET /briefing` (especificação, seção 5.1). */
export type BriefingFormDto = {
  formToken: string;
  /** `logoUrl` sempre `null`: não existe logo de igreja no código (D4). */
  church: { name: string; logoUrl: string | null };
  intro: string | null;
  ministries: { id: string; name: string }[];
  events: { id: string; title: string; startsAt: string; location: string | null }[];
  pieceTypes: {
    id: string;
    name: string;
    description: string | null;
    minLeadDays: number;
    extraQuestions: PieceTypeQuestion[];
  }[];
  channels: MediaChannel[];
  limits: { maxItems: number; maxAttachments: number; maxAttachmentBytes: number };
};

export type BriefingPanelFormDto = Pick<BriefingFormDto, 'ministries' | 'events' | 'pieceTypes' | 'channels' | 'limits'>;

/** Anexo do formulário: imagem (JPEG, PNG, WebP) ou PDF (extensões canônicas de `MEDIA_FILE_TYPES`). */
const ATTACHMENT_TYPES = ['jpg', 'png', 'webp', 'pdf'];
/** Horário de Brasília, sem horário de verão desde 2019. */
const BRASILIA_OFFSET = '-03:00';

const UNAVAILABLE = 'Formulário indisponível.';
const ATTACHMENT_FORMAT = 'Formato não aceito. Envie imagem (JPEG, PNG ou WebP) ou PDF.';
const ATTACHMENT_TOO_LARGE = 'O anexo excede o limite de 20 MB.';
const TOO_MANY_ATTACHMENTS = `Este formulário já tem ${REQUEST_LIMITS.maxAttachments} anexos.`;
const ATTACHMENT_NOT_FOUND = 'Arquivo não encontrado.';

/** Resposta do campo-armadilha (D10): igual à de um pedido gravado, sem dado nenhum. */
const TRAP_RESPONSE = { number: 0, urgent: false, trackingUrl: '' };

/**
 * Formulário público de briefing (`public/tenants/:slug/media`): configuração, anexos e envio.
 * Nenhuma resposta leva id interno do pedido, telefone, e-mail nem chave de storage.
 */
@Injectable()
export class PublicBriefingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: MediaFormTokenService,
    private readonly workflow: MediaWorkflowSettingsService,
    private readonly pieceTypes: MediaPieceTypesService,
    private readonly requests: MediaRequestsService,
    private readonly uploads: MediaUploadService,
  ) {}

  /** `GET /briefing`: tipos ativos e visíveis no formulário; um `formToken` novo a cada leitura. */
  async getForm(tenant: PublicTenant, now: Date = new Date()): Promise<BriefingFormDto> {
    const settings = await this.assertEnabled(tenant.id);
    const types = (await this.pieceTypes.list(tenant.id)).filter((t) => t.active && t.showInBriefing);
    return {
      formToken: this.tokens.issue(tenant.id, now).formToken,
      church: { name: tenant.name, logoUrl: null },
      intro: settings.briefingIntro,
      ministries: await this.ministries(tenant.id),
      events: await this.events(tenant.id, now),
      pieceTypes: types.map(toPublicPieceType),
      channels: Object.values(MediaChannel),
      limits: formLimits(),
    };
  }

  /** "Novo pedido" do painel (D6): todos os tipos ativos, sem olhar `briefingEnabled` nem `showInBriefing`. */
  async getPanelForm(tenantId: string, now: Date = new Date()): Promise<BriefingPanelFormDto> {
    const types = (await this.pieceTypes.list(tenantId)).filter((t) => t.active);
    return {
      ministries: await this.ministries(tenantId),
      events: await this.events(tenantId, now),
      pieceTypes: types.map(toPublicPieceType),
      channels: Object.values(MediaChannel),
      limits: formLimits(),
    };
  }

  /**
   * `POST /briefing/uploads`: imagem ou PDF até 20 MB, até 10 por `formToken` (422, D3). O arquivo
   * nasce fora do acervo, com origem `REQUEST` e o lote do token; a URL prende o tamanho (R1).
   */
  async beginUpload(
    tenant: PublicTenant,
    dto: BriefingUploadDto,
    now: Date = new Date(),
  ): Promise<{ assetId: string; uploadUrl: string; expiresAt: string }> {
    const { batchId } = this.tokens.verify(dto.formToken, tenant.id, now);
    await this.assertEnabled(tenant.id);
    const type = findMediaFileType(dto.fileName);
    if (!type || !ATTACHMENT_TYPES.includes(type.ext)) throw new UnprocessableEntityException(ATTACHMENT_FORMAT);
    if (dto.sizeBytes > REQUEST_LIMITS.maxAttachmentBytes) throw new UnprocessableEntityException(ATTACHMENT_TOO_LARGE);
    const inBatch = await this.prisma.mediaAsset.count({
      where: { tenantId: tenant.id, source: 'REQUEST', uploadBatchId: batchId },
    });
    if (inBatch >= REQUEST_LIMITS.maxAttachments) throw new UnprocessableEntityException(TOO_MANY_ATTACHMENTS);

    const begun = await this.uploads.begin(uploadContext(tenant.id, batchId), {
      fileName: dto.fileName,
      contentType: dto.contentType,
      sizeBytes: dto.sizeBytes,
    });
    // Até 20 MB o envio é sempre simples; o modo em partes não passa por aqui.
    if (begun.mode !== 'single') throw new InternalServerErrorException('Não foi possível preparar o envio do arquivo.');
    return { assetId: begun.assetId, uploadUrl: begun.uploadUrl, expiresAt: begun.expiresAt };
  }

  /** `POST /briefing/uploads/:assetId/complete`: só arquivo da igreja, origem `REQUEST` e do lote do token. */
  async completeUpload(
    tenant: PublicTenant,
    assetId: string,
    dto: FormTokenDto,
    now: Date = new Date(),
  ): Promise<{ assetId: string }> {
    const { batchId } = this.tokens.verify(dto.formToken, tenant.id, now);
    const found = await this.prisma.mediaAsset.findFirst({
      where: { id: assetId, tenantId: tenant.id, source: 'REQUEST', inLibrary: false, uploadBatchId: batchId },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(ATTACHMENT_NOT_FOUND);
    const asset = await this.uploads.complete(uploadContext(tenant.id, batchId), found.id);
    return { assetId: asset.id };
  }

  /**
   * `POST /briefing`. Campo-armadilha preenchido responde como se tivesse gravado, antes de
   * qualquer leitura ou escrita (D10). Responde só número, urgência e link: nunca o id interno.
   */
  async submit(
    tenant: PublicTenant,
    dto: SubmitBriefingDto,
    now?: Date,
  ): Promise<{ number: number; urgent: boolean; trackingUrl: string }> {
    if (dto.website && dto.website.trim() !== '') return { ...TRAP_RESPONSE };
    const { batchId } = this.tokens.verify(dto.formToken, tenant.id, now);
    await this.assertEnabled(tenant.id);
    const created = await this.requests.create({
      tenant,
      origin: 'PUBLIC_FORM',
      body: dto,
      attachmentIds: dto.attachmentIds ?? [],
      batchId,
      now,
    });
    return { number: created.number, urgent: created.urgent, trackingUrl: created.trackingUrl };
  }

  /** Configuração da igreja; formulário desligado responde 404. */
  private async assertEnabled(tenantId: string) {
    const settings = await this.workflow.get(tenantId);
    if (!settings.briefingEnabled) throw new NotFoundException(UNAVAILABLE);
    return settings;
  }

  private ministries(tenantId: string): Promise<{ id: string; name: string }[]> {
    return this.prisma.ministry.findMany({
      where: { tenantId, active: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true },
    });
  }

  /** Eventos publicados de hoje em diante (dia de Brasília), na ordem de data e hora. */
  private async events(tenantId: string, now: Date): Promise<BriefingFormDto['events']> {
    const rows = await this.prisma.event.findMany({
      where: { tenantId, published: true, date: { gte: startOfTodayInTimeZone(DEFAULT_EVENT_TIMEZONE, now) } },
      orderBy: [{ date: 'asc' }, { timeStart: 'asc' }],
      select: { id: true, title: true, date: true, timeStart: true, location: true },
    });
    return rows.map((e) => ({
      id: e.id,
      title: e.title,
      startsAt: `${formatDateOnly(e.date)}T${formatTimeOnly(e.timeStart) ?? '00:00:00'}${BRASILIA_OFFSET}`,
      location: e.location,
    }));
  }
}

/** Só o que o formulário mostra: sem checklist, cadeia de aprovação nem ordem. */
function toPublicPieceType(t: MediaPieceType): BriefingFormDto['pieceTypes'][number] {
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    minLeadDays: t.minLeadDays,
    extraQuestions: (Array.isArray(t.extraQuestions) ? t.extraQuestions : []) as PieceTypeQuestion[],
  };
}

function formLimits(): BriefingFormDto['limits'] {
  return {
    maxItems: REQUEST_LIMITS.maxItems,
    maxAttachments: REQUEST_LIMITS.maxAttachments,
    maxAttachmentBytes: REQUEST_LIMITS.maxAttachmentBytes,
  };
}

/** Contexto do anexo do formulário (nomes conferidos na Task 0). */
function uploadContext(tenantId: string, batchId: string): MediaUploadContext {
  return {
    tenantId,
    source: 'REQUEST',
    inLibrary: false,
    uploadedBy: null,
    uploadBatchId: batchId,
    limits: {
      accept: [...ATTACHMENT_TYPES],
      maxBytes: { IMAGE: REQUEST_LIMITS.maxAttachmentBytes, DOCUMENT: REQUEST_LIMITS.maxAttachmentBytes },
    },
    exactSize: true,
  };
}
