import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MediaAsset, MediaAssetStatus, MediaUploadBatch, MediaUploadLink } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { Mailer } from '../../mail/mailer';
import { TenantsService } from '../../tenants/tenants.service';
import { MediaUploadService } from '../upload/media-upload.service';
import type { MediaUploadBegin, MediaUploadContext, MediaUploadParts } from '../upload/media-upload.types';
import { BatchTokenService } from './batch-token.service';
import { panelUrl } from './panel-url';
import { buildUploadBatchNoticeEmail } from './upload-batch-notice.email';
import type {
  BatchTokenDto,
  CompleteLinkUploadDto,
  CreateBatchDto,
  LinkUploadPartsDto,
  OpenLinkUploadDto,
  PublicUploadPageDto,
} from './upload-links.dto';
import {
  BATCH_MAX_BYTES,
  IDLE_BATCH_MS,
  LINK_IMAGE_EXTS,
  LINK_IMAGE_MAX_BYTES,
  LINK_VIDEO_EXTS,
  LINK_VIDEO_MAX_BYTES,
  RECEIVED_STATUSES,
  REVIEW_QUEUE_LIMIT,
  assertLinkAcceptsFile,
  uploadLinkState,
} from './upload-links.rules';

type ChurchLink = { tenant: { id: string; name: string }; link: MediaUploadLink };
type Session = ChurchLink & { batch: MediaUploadBatch };

/**
 * Página pública de envio, sem login. Toda chamada confere, nesta ordem: igreja pelo slug, link
 * pelo token dentro da igreja, situação do link, `batchToken`, lote e, onde houver, arquivo do lote.
 */
@Injectable()
export class PublicUploadService {
  private readonly logger = new Logger(PublicUploadService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenants: TenantsService,
    private readonly uploads: MediaUploadService,
    private readonly batchTokens: BatchTokenService,
    private readonly mailer: Mailer,
    private readonly config: ConfigService,
  ) {}

  async page(slug: string, token: string): Promise<PublicUploadPageDto> {
    const { tenant, link } = await this.openLink(slug, token);
    return {
      church: { name: tenant.name, logoUrl: null },
      title: link.title,
      message: link.message,
      consentText: link.consentText,
      acceptVideo: link.acceptVideo,
      maxFiles: link.maxFilesPerSender,
      limits: { imageBytes: LINK_IMAGE_MAX_BYTES, videoBytes: LINK_VIDEO_MAX_BYTES },
      expiresAt: link.expiresAt?.toISOString() ?? null,
    };
  }

  async createBatch(slug: string, token: string, dto: CreateBatchDto): Promise<{ batchToken: string; remaining: number }> {
    const { tenant, link } = await this.openLink(slug, token);
    // Robô: resposta igual, com a sessão de um lote que não existe (D7).
    if (dto.website) return this.session(randomUUID(), link);
    await this.assertQueueOpen(tenant.id);
    const batch = await this.prisma.mediaUploadBatch.create({
      data: {
        tenantId: tenant.id,
        uploadLinkId: link.id,
        senderName: dto.name,
        senderContact: dto.contact ?? null,
        // Cópia: editar o texto no link não muda o que esta pessoa aceitou.
        consentText: link.consentText,
        consentAt: new Date(),
      },
    });
    return this.session(batch.id, link);
  }

  async openUpload(slug: string, token: string, dto: OpenLinkUploadDto): Promise<MediaUploadBegin> {
    const s = await this.openSession(slug, token, dto.batchToken);
    if (s.batch.finishedAt) throw new ConflictException('Este envio já foi concluído. Comece outro.');
    await this.assertQueueOpen(s.tenant.id);
    assertLinkAcceptsFile(s.link, dto);
    const used = await this.usage(s);
    if (used.files >= s.link.maxFilesPerSender) {
      throw new UnprocessableEntityException(`Este envio já chegou ao máximo de ${s.link.maxFilesPerSender} arquivos.`);
    }
    if (used.bytes + BigInt(dto.sizeBytes) > BigInt(BATCH_MAX_BYTES)) {
      throw new UnprocessableEntityException('Este envio já chegou ao máximo de 20 GB.');
    }
    return this.uploads.begin(this.context(s), {
      fileName: dto.fileName,
      contentType: dto.contentType,
      sizeBytes: dto.sizeBytes,
      width: dto.width ?? null,
      height: dto.height ?? null,
      durationSeconds: dto.durationSeconds ?? null,
    });
  }

  async parts(slug: string, token: string, assetId: string, dto: LinkUploadPartsDto): Promise<MediaUploadParts> {
    const { ctx } = await this.openAsset(slug, token, assetId, dto.batchToken);
    return this.uploads.parts(ctx, assetId, dto.numbers);
  }

  async complete(slug: string, token: string, assetId: string, dto: CompleteLinkUploadDto): Promise<MediaAsset> {
    const { ctx } = await this.openAsset(slug, token, assetId, dto.batchToken);
    return this.uploads.complete(ctx, assetId, dto.parts?.map((p) => ({ number: p.number, etag: p.etag })));
  }

  async poster(
    slug: string,
    token: string,
    assetId: string,
    batchToken: string,
    file: { buffer: Buffer },
  ): Promise<MediaAsset> {
    const { ctx, asset } = await this.openAsset(slug, token, assetId, batchToken);
    // O `batchToken` vale 12 horas: sem isto, daria para trocar a miniatura de um vídeo já aprovado.
    if (asset.status !== 'UPLOADING' && asset.status !== 'PROCESSING') {
      throw new ConflictException('Este vídeo já foi processado.');
    }
    return this.uploads.poster(ctx, assetId, file);
  }

  async cancel(slug: string, token: string, assetId: string, dto: BatchTokenDto): Promise<void> {
    const { ctx } = await this.openAsset(slug, token, assetId, dto.batchToken);
    await this.uploads.cancel(ctx, assetId);
  }

  async status(
    slug: string,
    token: string,
    dto: BatchTokenDto,
  ): Promise<{ files: { assetId: string; status: MediaAssetStatus; processingError: string | null }[]; remaining: number }> {
    const { tenant, link, batch } = await this.openSession(slug, token, dto.batchToken);
    const rows = await this.prisma.mediaAsset.findMany({
      where: this.batchAssets(tenant.id, batch.id),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, status: true, processingError: true },
    });
    return {
      files: rows.map((a) => ({ assetId: a.id, status: a.status, processingError: a.processingError })),
      remaining: Math.max(0, link.maxFilesPerSender - rows.length),
    };
  }

  /** "Concluir envio". Repetir devolve o mesmo número; lote vazio, já apagado, devolve zero. */
  async finish(slug: string, token: string, dto: BatchTokenDto): Promise<{ received: number }> {
    const { tenant, link } = await this.openLink(slug, token);
    const { batchId } = this.batchTokens.verify(dto.batchToken, link.id);
    return this.closeBatch(tenant.id, batchId, 'sender');
  }

  /**
   * Fecha o lote e avisa a equipe uma vez só. Nada de storage ou e-mail dentro de transação: cada
   * passo pode ser repetido, e `finishedAt` e `notifiedAt` só são gravados por quem chega primeiro.
   */
  async closeBatch(tenantId: string, batchId: string, by: 'sender' | 'routine'): Promise<{ received: number }> {
    const batch = await this.prisma.mediaUploadBatch.findFirst({
      where: { id: batchId, tenantId },
      include: { uploadLink: true, tenant: { select: { name: true } } },
    });
    if (!batch) return { received: 0 };
    const files = this.batchAssets(tenantId, batchId);
    if (by === 'sender') {
      const open = await this.prisma.mediaAsset.findMany({ where: { ...files, status: 'UPLOADING' }, select: { id: true } });
      const ctx = this.context({ tenant: { id: tenantId, name: batch.tenant.name }, link: batch.uploadLink, batch });
      for (const { id } of open) await this.cancelOpen(ctx, id);
    }
    if ((await this.prisma.mediaAsset.count({ where: files })) === 0) {
      await this.prisma.mediaUploadBatch.deleteMany({ where: { id: batchId, tenantId } });
      return { received: 0 };
    }
    const now = new Date();
    await this.prisma.mediaUploadBatch.updateMany({ where: { id: batchId, tenantId, finishedAt: null }, data: { finishedAt: now } });
    const received = await this.prisma.mediaAsset.count({ where: { ...files, status: { in: RECEIVED_STATUSES } } });
    if (received > 0) {
      const { count } = await this.prisma.mediaUploadBatch.updateMany({
        where: { id: batchId, tenantId, notifiedAt: null },
        data: { notifiedAt: now },
      });
      if (count === 1) {
        await this.notify(batchId, batch.uploadLink.notifyEmails, {
          churchName: batch.tenant.name,
          linkTitle: batch.uploadLink.title,
          senderName: batch.senderName,
          received,
        });
      }
    }
    return { received };
  }

  /**
   * Lotes sem atividade há mais de 2 horas e sem arquivo em envio. O link não precisa estar ativo:
   * lote de link revogado também fecha. Devolve quantos fechou.
   */
  async closeIdleBatches(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - IDLE_BATCH_MS);
    const open = await this.prisma.mediaUploadBatch.findMany({
      where: { finishedAt: null, createdAt: { lt: cutoff } },
      select: { id: true, tenantId: true },
    });
    if (open.length === 0) return 0;
    const groups = await this.prisma.mediaAsset.groupBy({
      by: ['uploadBatchId', 'status'],
      where: { source: 'UPLOAD_LINK', uploadBatchId: { in: open.map((b) => b.id) } },
      _max: { updatedAt: true },
    });
    const busy = new Set(
      groups
        .filter((g) => g.status === 'UPLOADING' || (g._max.updatedAt && g._max.updatedAt >= cutoff))
        .map((g) => g.uploadBatchId),
    );
    let closed = 0;
    for (const { id, tenantId } of open) {
      if (busy.has(id)) continue;
      try {
        await this.closeBatch(tenantId, id, 'routine');
        closed += 1;
      } catch (err) {
        this.logger.error(`Falha ao fechar o lote ${id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return closed;
  }

  /** O arquivo pode ter terminado ou sumido neste instante: nos dois casos não há mais o que cancelar. */
  private async cancelOpen(ctx: MediaUploadContext, assetId: string): Promise<void> {
    try {
      await this.uploads.cancel(ctx, assetId);
    } catch (err) {
      if (!(err instanceof ConflictException) && !(err instanceof NotFoundException)) throw err;
    }
  }

  /** Uma mensagem por endereço; falha vai para o log (sem o endereço) e não desfaz nada. */
  private async notify(
    batchId: string,
    emails: string[],
    notice: Omit<Parameters<typeof buildUploadBatchNoticeEmail>[0], 'to' | 'receivedUrl'>,
  ): Promise<void> {
    for (const to of emails) {
      try {
        const receivedUrl = panelUrl(this.config, '/midia/acervo/recebidos');
        await this.mailer.send(buildUploadBatchNoticeEmail({ ...notice, to, receivedUrl }));
      } catch (err) {
        this.logger.warn(`Falha ao avisar o lote ${batchId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  /** Igreja e link ativo; revogar vale na hora, também para quem está no meio do envio. */
  private async openLink(slug: string, token: string): Promise<ChurchLink> {
    const tenant = await this.tenants.findBySlugOrThrow(slug);
    const link = await this.prisma.mediaUploadLink.findFirst({ where: { token, tenantId: tenant.id } });
    if (!link) throw new NotFoundException('Link não encontrado.');
    if (uploadLinkState(link) !== 'ACTIVE') throw new GoneException('Este link de envio foi encerrado.');
    return { tenant, link };
  }

  private async openSession(slug: string, token: string, batchToken: string): Promise<Session> {
    const { tenant, link } = await this.openLink(slug, token);
    const { batchId } = this.batchTokens.verify(batchToken, link.id);
    const batch = await this.prisma.mediaUploadBatch.findFirst({
      where: { id: batchId, tenantId: tenant.id, uploadLinkId: link.id },
    });
    if (!batch) throw new NotFoundException('Envio não encontrado. Recomece.');
    return { tenant, link, batch };
  }

  private async openAsset(slug: string, token: string, assetId: string, batchToken: string) {
    const s = await this.openSession(slug, token, batchToken);
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id: assetId, ...this.batchAssets(s.tenant.id, s.batch.id) },
      select: { id: true, status: true },
    });
    if (!asset) throw new NotFoundException('Arquivo não encontrado.');
    return { ctx: this.context(s), asset };
  }

  /** `uploadBatchId` também agrupa anexos do briefing: a origem entra sempre no filtro. */
  private batchAssets(tenantId: string, batchId: string) {
    return { tenantId, source: 'UPLOAD_LINK' as const, uploadBatchId: batchId };
  }

  private context({ tenant, link, batch }: Session): MediaUploadContext {
    return {
      tenantId: tenant.id,
      source: 'UPLOAD_LINK',
      inLibrary: true,
      watermark: false,
      uploadedBy: null,
      creditName: batch.senderName, // o contato fica só no lote
      collectionId: link.collectionId,
      uploadLinkId: link.id,
      uploadBatchId: batch.id,
      limits: {
        accept: link.acceptVideo ? [...LINK_IMAGE_EXTS, ...LINK_VIDEO_EXTS] : [...LINK_IMAGE_EXTS],
        maxBytes: { IMAGE: LINK_IMAGE_MAX_BYTES, VIDEO: LINK_VIDEO_MAX_BYTES },
      },
      exactSize: true,
    };
  }

  private session(batchId: string, link: MediaUploadLink): { batchToken: string; remaining: number } {
    return { batchToken: this.batchTokens.issue({ batchId, linkId: link.id }), remaining: link.maxFilesPerSender };
  }

  /** Toda linha conta para o máximo por pessoa: cancelar libera a vaga, falhar não (D6). */
  private async usage({ tenant, batch }: Session): Promise<{ files: number; bytes: bigint }> {
    const sum = await this.prisma.mediaAsset.aggregate({
      where: this.batchAssets(tenant.id, batch.id),
      _count: { _all: true },
      _sum: { sizeBytes: true },
    });
    return { files: sum._count._all, bytes: sum._sum.sizeBytes ?? 0n };
  }

  private async assertQueueOpen(tenantId: string): Promise<void> {
    const waiting = await this.prisma.mediaAsset.count({ where: { tenantId, source: 'UPLOAD_LINK', status: 'IN_REVIEW' } });
    if (waiting > REVIEW_QUEUE_LIMIT) {
      throw new HttpException('Estamos com muitos envios aguardando. Tente mais tarde.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
