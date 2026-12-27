import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { MediaAsset, MediaAssetStatus, MediaUploadBatch, MediaUploadLink } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { TenantsService } from '../../tenants/tenants.service';
import { MediaUploadService } from '../upload/media-upload.service';
import type { MediaUploadBegin, MediaUploadContext, MediaUploadParts } from '../upload/media-upload.types';
import { BatchTokenService } from './batch-token.service';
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
  LINK_IMAGE_EXTS,
  LINK_IMAGE_MAX_BYTES,
  LINK_VIDEO_EXTS,
  LINK_VIDEO_MAX_BYTES,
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
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenants: TenantsService,
    private readonly uploads: MediaUploadService,
    private readonly batchTokens: BatchTokenService,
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
