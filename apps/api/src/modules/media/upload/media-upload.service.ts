import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { MediaAsset, MediaAssetKind } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthUser } from '../../auth/auth-user';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { detectImageType } from '../../storage/storage.service';
import { MediaJobsService } from '../worker/media-jobs.service';
import {
  GB,
  MB,
  MEDIA_HEIC_MESSAGE,
  MEDIA_PART_SIZE_BYTES,
  MEDIA_SINGLE_UPLOAD_MAX_BYTES,
  findMediaFileType,
  type MediaFileType,
} from './media-file-types';
import {
  MEDIA_JOB_PROCESS_ASSET,
  type MediaUploadBegin,
  type MediaUploadContext,
  type MediaUploadFileInput,
  type MediaUploadPart,
  type MediaUploadParts,
} from './media-upload.types';

const ORIGINAL_FOLDER = 'media/original';
const THUMB_FOLDER = 'media/thumb';
const HOUR_MS = 60 * 60 * 1000;
/** Envio simples: a URL de `PUT` vale 1 hora. */
const SINGLE_EXPIRES_MS = HOUR_MS;
/** Envio em partes: a rotina de limpeza apaga o `UPLOADING` com mais de 24 horas. */
const MULTIPART_EXPIRES_MS = 24 * HOUR_MS;
export const MEDIA_POSTER_MAX_BYTES = 5 * MB;
const POSTER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const NOT_FOUND = 'Arquivo não encontrado.';
const FORMAT_NOT_ACCEPTED = 'Formato não aceito.';
const KIND_MISMATCH = 'O tipo informado não combina com o formato do arquivo.';
const ALREADY_DONE = 'Este envio já foi concluído.';
const NOT_MULTIPART = 'Este envio não é em partes.';
const PART_OUT_OF_RANGE = 'Número de parte fora do envio.';
const INCOMPLETE = 'Envio incompleto.';
const NOT_ARRIVED = 'O arquivo ainda não chegou.';
const SIZE_MISMATCH = 'O arquivo recebido não confere com o declarado. Envie de novo.';
const POSTER_ONLY_VIDEO = 'A miniatura só vale para vídeo.';
const POSTER_FORMAT = 'Formato não aceito. Envie JPEG, PNG ou WebP.';
export const MEDIA_POSTER_TOO_LARGE_MESSAGE = 'A miniatura excede o limite de 5 MB.';

/** Tipos aceitos para cada formato do grupo IMAGE; os demais grupos só aceitam o `kind` da tabela. */
const IMAGE_KINDS: readonly MediaAssetKind[] = ['PHOTO', 'ARTWORK', 'BRAND'];

function formatLimit(bytes: number): string {
  if (bytes >= GB && bytes % GB === 0) return `${bytes / GB} GB`;
  return `${Math.floor(bytes / MB)} MB`;
}

function stripExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

/**
 * Envio de arquivos do acervo direto do navegador para o bucket privado (R2).
 * A API autoriza antes (`begin`, `parts`) e confere depois (`complete`). Usado pelas rotas do painel
 * e pelas rotas públicas das etapas seguintes, cada uma com o seu `MediaUploadContext`.
 * Nenhuma chamada ao storage acontece dentro de transação do banco.
 */
@Injectable()
export class MediaUploadService {
  private readonly logger = new Logger(MediaUploadService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly jobs: MediaJobsService,
  ) {}

  /** Abre o envio: assina o `PUT` (até 64 MB) ou abre as partes, e grava o arquivo em `UPLOADING`. */
  async begin(ctx: MediaUploadContext, file: MediaUploadFileInput): Promise<MediaUploadBegin> {
    const type = this.resolveType(ctx, file.fileName);
    const kind = this.resolveKind(type, file.kind);
    const max = this.maxBytes(ctx, type);
    if (file.sizeBytes > max) {
      throw new PayloadTooLargeException(`O arquivo excede o limite de ${formatLimit(max)}.`);
    }
    const collectionId = ctx.collectionId ?? null;
    if (collectionId) {
      const found = await this.prisma.mediaCollection.findFirst({
        where: { id: collectionId, tenantId: ctx.tenantId },
        select: { id: true },
      });
      if (!found) throw new NotFoundException('Pasta não encontrada.');
    }

    const target = { tenantId: ctx.tenantId, folder: ORIGINAL_FOLDER, ext: type.ext, contentType: file.contentType };
    const single = file.sizeBytes <= MEDIA_SINGLE_UPLOAD_MAX_BYTES;
    let key: string;
    let uploadUrl: string | null = null;
    let uploadId: string | null = null;
    if (single) {
      ({ key, url: uploadUrl } = await this.storage.createUploadUrl(
        ctx.exactSize ? { ...target, contentLength: file.sizeBytes } : target,
      ));
    } else {
      ({ key, uploadId } = await this.storage.createMultipartUpload(target));
    }

    const title = stripExtension(file.fileName).trim().slice(0, 255) || file.fileName.slice(0, 255);
    let asset: MediaAsset;
    try {
      asset = await this.prisma.mediaAsset.create({
        data: {
          tenantId: ctx.tenantId,
          kind,
          status: 'UPLOADING',
          source: ctx.source,
          inLibrary: ctx.inLibrary,
          title,
          originalName: file.fileName.slice(0, 255),
          contentType: type.contentType,
          sizeBytes: BigInt(file.sizeBytes),
          storageKey: key,
          width: file.width ?? null,
          height: file.height ?? null,
          durationSeconds: file.durationSeconds ?? null,
          collectionId,
          creditName: ctx.creditName ?? null,
          creditContact: ctx.creditContact ?? null,
          uploadLinkId: ctx.uploadLinkId ?? null,
          uploadBatchId: ctx.uploadBatchId ?? null,
          uploadedById: ctx.uploadedBy?.id ?? null,
          uploadedByName: ctx.uploadedBy?.name ?? null,
          multipartUploadId: uploadId,
        },
      });
    } catch (err) {
      if (uploadId) await this.quietly('cancelar as partes', () => this.storage.abortMultipartUpload(key, uploadId));
      throw err;
    }

    if (single) {
      return {
        assetId: asset.id,
        mode: 'single',
        uploadUrl: uploadUrl as string,
        expiresAt: new Date(Date.now() + SINGLE_EXPIRES_MS).toISOString(),
      };
    }
    return {
      assetId: asset.id,
      mode: 'multipart',
      partSizeBytes: MEDIA_PART_SIZE_BYTES,
      partCount: Math.ceil(file.sizeBytes / MEDIA_PART_SIZE_BYTES),
      expiresAt: new Date(Date.now() + MULTIPART_EXPIRES_MS).toISOString(),
    };
  }

  /** Partes que o R2 já tem e URLs para os números pedidos que ainda faltam. */
  async parts(ctx: MediaUploadContext, assetId: string, numbers: number[]): Promise<MediaUploadParts> {
    const asset = await this.findOwned(ctx, assetId);
    if (asset.status !== 'UPLOADING') throw new ConflictException(ALREADY_DONE);
    if (!asset.multipartUploadId) throw new ConflictException(NOT_MULTIPART);
    const partCount = this.partCount(asset);
    if (numbers.some((n) => n < 1 || n > partCount)) throw new BadRequestException(PART_OUT_OF_RANGE);

    const uploadId = asset.multipartUploadId;
    const have = await this.storage.listUploadedParts(asset.storageKey, uploadId);
    const uploaded = have.map((p) => ({ number: p.number, etag: p.etag }));
    const done = new Set(uploaded.map((p) => p.number));
    const missing = [...new Set(numbers)].filter((n) => !done.has(n)).sort((a, b) => a - b);
    const urls: { number: number; url: string }[] = [];
    for (const n of missing) {
      urls.push({ number: n, url: await this.storage.signUploadPart(asset.storageKey, uploadId, n) });
    }
    return { urls, uploaded };
  }

  /**
   * Fecha o envio e confere o objeto real. Conferiu: passa para `PROCESSING` e cria o job, numa
   * transação só do banco. Fora de `UPLOADING`, devolve o registro como está.
   */
  async complete(ctx: MediaUploadContext, assetId: string, parts?: MediaUploadPart[]): Promise<MediaAsset> {
    const asset = await this.findOwned(ctx, assetId);
    if (asset.status !== 'UPLOADING') return asset;

    let head = await this.storage.headPrivateObject(asset.storageKey);
    // Em partes, o objeto só existe depois de juntar; se já existe, uma chamada anterior juntou.
    if (!head && asset.multipartUploadId) {
      const partCount = this.partCount(asset);
      const list: MediaUploadPart[] = parts?.length
        ? parts
        : await this.storage.listUploadedParts(asset.storageKey, asset.multipartUploadId);
      const byNumber = new Map<number, string>();
      for (const p of list) if (p.number >= 1 && p.number <= partCount) byNumber.set(p.number, p.etag);
      if (byNumber.size !== partCount) throw new ConflictException(INCOMPLETE);
      const ordered = [...byNumber.entries()].sort((a, b) => a[0] - b[0]).map(([number, etag]) => ({ number, etag }));
      await this.storage.completeMultipartUpload(asset.storageKey, asset.multipartUploadId, ordered);
      head = await this.storage.headPrivateObject(asset.storageKey);
    }
    if (!head) return this.doneOrNotArrived(ctx, assetId);

    const type = findMediaFileType(asset.originalName);
    const max = type ? this.maxBytes(ctx, type) : Number.POSITIVE_INFINITY;
    if (head.sizeBytes !== Number(asset.sizeBytes) || head.sizeBytes > max) {
      await this.storage.deletePrivateObject(asset.storageKey);
      if (asset.thumbKey) await this.quietly('apagar a miniatura', () => this.storage.deletePrivateObject(asset.thumbKey as string));
      await this.prisma.mediaAsset.deleteMany({ where: { id: asset.id, tenantId: ctx.tenantId, status: 'UPLOADING' } });
      throw new UnprocessableEntityException(SIZE_MISMATCH);
    }

    // Rota pública: a URL do envio simples continua valendo até 1 hora. O que foi conferido passa para
    // uma chave que ela não alcança; sem isto, daria para trocar o conteúdo depois da aprovação.
    const sentKey = asset.storageKey;
    let sealed: string | null = null;
    if (ctx.exactSize && !asset.multipartUploadId) {
      const copy = head.etag
        ? await this.storage.copyPrivateObject({
            fromKey: sentKey,
            etag: head.etag,
            tenantId: ctx.tenantId,
            folder: ORIGINAL_FOLDER,
            ext: sentKey.slice(sentKey.lastIndexOf('.') + 1),
          })
        : null;
      if (!copy) return this.doneOrNotArrived(ctx, assetId);
      sealed = copy.key;
    }

    let claimed = false;
    try {
      claimed = await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.mediaAsset.updateMany({
          where: { id: asset.id, tenantId: ctx.tenantId, status: 'UPLOADING' },
          data: {
            status: 'PROCESSING',
            etag: head.etag ? head.etag.slice(0, 64) : null,
            multipartUploadId: null,
            ...(sealed ? { storageKey: sealed } : {}),
          },
        });
        if (count !== 1) return false;
        await this.jobs.enqueue(
          {
            tenantId: ctx.tenantId,
            type: MEDIA_JOB_PROCESS_ASSET,
            assetId: asset.id,
            payload: { watermark: ctx.watermark === true },
          },
          tx,
        );
        return true;
      });
    } finally {
      // Sobra uma das duas: a de envio, se a troca valeu; a cópia, se outra chamada ganhou ou o banco falhou.
      if (sealed) {
        const leftover = claimed ? sentKey : sealed;
        await this.quietly('apagar a cópia que sobrou', () => this.storage.deletePrivateObject(leftover));
      }
    }
    // Sem `count === 1` não há job: ou outro `complete` ganhou (devolve o registro como está) ou o
    // envio foi cancelado no meio (o registro sumiu e `findOwned` responde 404).
    return this.findOwned(ctx, assetId);
  }

  /** O objeto sumiu ou mudou: ou outra chamada já concluiu (devolve o registro) ou não chegou (409). */
  private async doneOrNotArrived(ctx: MediaUploadContext, assetId: string): Promise<MediaAsset> {
    const current = await this.findOwned(ctx, assetId);
    if (current.status === 'UPLOADING') throw new ConflictException(NOT_ARRIVED);
    return current;
  }

  /** Miniatura de vídeo capturada no navegador: JPEG, PNG ou WebP até 5 MB, gravada como chegou. */
  async poster(ctx: MediaUploadContext, assetId: string, file: { buffer: Buffer }): Promise<MediaAsset> {
    const asset = await this.findOwned(ctx, assetId);
    if (asset.kind !== 'VIDEO') throw new UnprocessableEntityException(POSTER_ONLY_VIDEO);
    const previous = asset.thumbKey;
    const body = file?.buffer;
    if (!body || body.length === 0) throw new BadRequestException('Arquivo não enviado.');
    const image = detectImageType(body);
    if (!image || !POSTER_TYPES.includes(image.mime)) throw new BadRequestException(POSTER_FORMAT);
    if (body.length > MEDIA_POSTER_MAX_BYTES) throw new PayloadTooLargeException(MEDIA_POSTER_TOO_LARGE_MESSAGE);

    const { key } = await this.storage.putPrivateObject({
      tenantId: ctx.tenantId,
      folder: THUMB_FOLDER,
      body,
      contentType: image.mime,
      ext: image.extension.replace(/^\./, ''),
    });
    const { count } = await this.prisma.mediaAsset.updateMany({
      where: { id: asset.id, tenantId: ctx.tenantId },
      data: { thumbKey: key },
    });
    if (count !== 1) {
      await this.quietly('apagar a miniatura', () => this.storage.deletePrivateObject(key));
      throw new NotFoundException(NOT_FOUND);
    }
    if (previous) {
      await this.quietly('apagar a miniatura anterior', () => this.storage.deletePrivateObject(previous));
    }
    return this.findOwned(ctx, assetId);
  }

  /**
   * Cancela um envio em `UPLOADING`. Primeiro reivindica apagando o registro (só se ainda está em
   * `UPLOADING`); depois, em melhor esforço, aborta as partes e apaga objeto e miniatura. Objeto órfão
   * é menos grave que um registro sem arquivo.
   */
  async cancel(ctx: MediaUploadContext, assetId: string): Promise<void> {
    const asset = await this.findOwned(ctx, assetId);
    const { storageKey, thumbKey, multipartUploadId } = asset;
    const { count } = await this.prisma.mediaAsset.deleteMany({
      where: { id: asset.id, tenantId: ctx.tenantId, status: 'UPLOADING' },
    });
    if (count !== 1) throw new ConflictException(ALREADY_DONE);
    const id = asset.id;
    if (multipartUploadId) {
      await this.quietly(`cancelar as partes do arquivo ${id}`, () =>
        this.storage.abortMultipartUpload(storageKey, multipartUploadId),
      );
    }
    await this.quietly(`apagar o original do arquivo ${id}`, () => this.storage.deletePrivateObject(storageKey));
    if (thumbKey) {
      await this.quietly(`apagar a miniatura do arquivo ${id}`, () => this.storage.deletePrivateObject(thumbKey));
    }
  }

  /** Quem envia pelo painel: nome (ou e-mail) do `AdminUser`. */
  async uploader(user: AuthUser): Promise<{ id: string; name: string }> {
    const u = await this.prisma.adminUser.findUnique({
      where: { id: user.userId },
      select: { name: true, email: true },
    });
    return { id: user.userId, name: (u?.name?.trim() || u?.email || user.email).slice(0, 255) };
  }

  private resolveType(ctx: MediaUploadContext, fileName: string): MediaFileType {
    const dot = fileName.lastIndexOf('.');
    const ext = dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : '';
    if (ext === 'heic' || ext === 'heif') throw new BadRequestException(MEDIA_HEIC_MESSAGE);
    const type = findMediaFileType(fileName);
    if (!type) throw new BadRequestException(FORMAT_NOT_ACCEPTED);
    if (ctx.limits?.accept && !ctx.limits.accept.includes(type.ext)) {
      throw new BadRequestException(FORMAT_NOT_ACCEPTED);
    }
    return type;
  }

  private resolveKind(type: MediaFileType, kind: MediaAssetKind | undefined): MediaAssetKind {
    if (!kind) return type.kind;
    const allowed = type.group === 'IMAGE' ? IMAGE_KINDS : [type.kind];
    if (!allowed.includes(kind)) throw new BadRequestException(KIND_MISMATCH);
    return kind;
  }

  private maxBytes(ctx: MediaUploadContext, type: MediaFileType): number {
    const own = ctx.limits?.maxBytes?.[type.group];
    return own === undefined ? type.maxBytes : Math.min(type.maxBytes, own);
  }

  private partCount(asset: MediaAsset): number {
    return Math.ceil(Number(asset.sizeBytes) / MEDIA_PART_SIZE_BYTES);
  }

  /** O arquivo do contexto: mesma igreja, mesma origem e, se o contexto traz lote, o mesmo lote. */
  private async findOwned(ctx: MediaUploadContext, assetId: string): Promise<MediaAsset> {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: {
        id: assetId,
        tenantId: ctx.tenantId,
        source: ctx.source,
        ...(ctx.uploadBatchId ? { uploadBatchId: ctx.uploadBatchId } : {}),
      },
    });
    if (!asset) throw new NotFoundException(NOT_FOUND);
    return asset;
  }

  /** Limpeza que não deve derrubar a resposta: registra a falha e segue. */
  private async quietly(what: string, fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.logger.warn(`Falha ao ${what}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
