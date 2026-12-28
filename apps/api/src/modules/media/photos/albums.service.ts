import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type MediaAlbum } from '@prisma/client';
import { type Paged, pageArgs, toPaged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { formatTimeOnly } from '../../events/event-format.util';
import { addDays, fmtDay, parseDay, todayDay } from '../../ledger/core/ledger-dates';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { mediaAccess } from '../access/media-access';
import { MediaUploadService } from '../upload/media-upload.service';
import { ALBUM_NOT_FOUND, lockAlbum } from './album-lock';
import {
  ALBUM_PHOTO_ORDER,
  ALBUM_TITLE_MAX,
  albumDisplayState,
  albumPermissions,
  albumTitleFromService,
  closeDeletablePhotosWhere,
  notAllowedIn,
} from './album-rules';
import type { AlbumCloseStats, AlbumCounts, AlbumOfferCounts, AlbumSourceDto, MediaAlbumDto } from './album.types';
import { AlbumRecognitionService } from './faces/album-recognition.service';
import type { AlbumSourcesQueryDto, CreateAlbumDto, ListAlbumsQueryDto, UpdateAlbumDto } from './dto/photos.dto';
import {
  ALBUMS_PAGE_SIZE,
  ALBUM_SOURCES_FUTURE_DAYS,
  ALBUM_SOURCES_MAX_DAYS,
  ALBUM_SOURCES_PAST_DAYS,
  ALBUM_TX,
  ALBUM_UPLOAD_LIVE_MS,
} from './photos.constants';

export type AlbumTotals = AlbumCounts & { pendingDeletion: number };

const MODULE = 'media';
const ENTITY = 'MediaAlbum';

/** Envio que ainda pode chegar: depois de `ALBUM_UPLOAD_LIVE_MS` a URL venceu. */
export function liveUploadsWhere(now: Date = new Date()): Prisma.MediaAssetWhereInput {
  return { status: 'UPLOADING', createdAt: { gte: new Date(now.getTime() - ALBUM_UPLOAD_LIVE_MS) } };
}

/** Arquivos do álbum ligados pelo lote (`uploadBatchId` = id do álbum), tenham ou não virado foto. */
export function albumAssetsWhere(tenantId: string, albumId: string): Prisma.MediaAssetWhereInput {
  return { tenantId, source: 'ALBUM', uploadBatchId: albumId };
}

/** Criar, listar, ler, alterar e apagar álbuns, e o formato de resposta deles. */
@Injectable()
export class AlbumsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly audit: AuditService,
    private readonly uploads: MediaUploadService,
    private readonly recognition: AlbumRecognitionService,
  ) {}

  async list(user: AuthUser, q: ListAlbumsQueryDto): Promise<Paged<MediaAlbumDto>> {
    const page = { page: q.page, limit: q.limit ?? ALBUMS_PAGE_SIZE };
    const where: Prisma.MediaAlbumWhereInput = {
      tenantId: user.tenantId,
      ...(q.status?.length ? { status: { in: q.status } } : {}),
      ...(q.from || q.to
        ? { date: { ...(q.from ? { gte: parseDay(q.from) } : {}), ...(q.to ? { lte: parseDay(q.to) } : {}) } }
        : {}),
      ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.mediaAlbum.findMany({
        where,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(page),
      }),
      this.prisma.mediaAlbum.count({ where }),
    ]);
    return toPaged(await this.toDtos(rows, user), total, page);
  }

  /** Cultos e eventos do período, do mais recente. Com uma data só, a outra sai do intervalo padrão. */
  async sources(tenantId: string, q: AlbumSourcesQueryDto): Promise<AlbumSourceDto[]> {
    const span = ALBUM_SOURCES_PAST_DAYS + ALBUM_SOURCES_FUTURE_DAYS;
    const from = q.from ? parseDay(q.from) : q.to ? addDays(parseDay(q.to), -span) : addDays(todayDay(), -ALBUM_SOURCES_PAST_DAYS);
    const to = q.to ? parseDay(q.to) : q.from ? addDays(from, span) : addDays(todayDay(), ALBUM_SOURCES_FUTURE_DAYS);
    if (to < from) throw new BadRequestException('A data final vem antes da inicial.');
    if (to > addDays(from, ALBUM_SOURCES_MAX_DAYS)) {
      throw new BadRequestException(`Escolha um período de até ${ALBUM_SOURCES_MAX_DAYS} dias.`);
    }
    const where = { tenantId, date: { gte: from, lte: to } };
    const [services, events] = await Promise.all([
      this.prisma.worshipService.findMany({ where, select: { id: true, name: true, date: true, startTime: true } }),
      this.prisma.event.findMany({ where, select: { id: true, title: true, date: true, timeStart: true } }),
    ]);
    const albums = await this.prisma.mediaAlbum.findMany({
      where: {
        tenantId,
        OR: [{ worshipServiceId: { in: services.map((s) => s.id) } }, { eventId: { in: events.map((e) => e.id) } }],
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true, worshipServiceId: true, eventId: true },
    });
    // Do mais antigo ao mais novo: num evento com vários álbuns fica o mais recente.
    const albumOf = new Map(albums.map((a) => [a.worshipServiceId ?? a.eventId, a.id]));
    const out: AlbumSourceDto[] = [
      ...services.map((s) => ({
        type: 'WORSHIP_SERVICE' as const,
        id: s.id,
        title: s.name,
        date: fmtDay(s.date)!,
        startTime: s.startTime,
        albumId: albumOf.get(s.id) ?? null,
      })),
      ...events.map((e) => ({
        type: 'EVENT' as const,
        id: e.id,
        title: e.title,
        date: fmtDay(e.date)!,
        startTime: formatTimeOnly(e.timeStart)?.slice(0, 5) ?? null,
        albumId: albumOf.get(e.id) ?? null,
      })),
    ];
    const key = (s: AlbumSourceDto) => `${s.date} ${s.startTime ?? ''}`;
    return out.sort((a, b) => key(b).localeCompare(key(a)));
  }

  async create(user: AuthUser, dto: CreateAlbumDto): Promise<MediaAlbumDto> {
    const { tenantId } = user;
    const source = await this.sourceOf(tenantId, dto);
    if (source.worshipServiceId) await this.assertNoAlbum(user, source.worshipServiceId);
    const author = await this.uploads.uploader(user);
    let album: MediaAlbum;
    try {
      album = await this.prisma.$transaction(async (tx) => {
        const row = await tx.mediaAlbum.create({
          data: { tenantId, ...source, createdById: author.id, createdByName: author.name },
        });
        await this.audit.record(
          {
            tenantId,
            actor: author,
            module: MODULE,
            entityType: ENTITY,
            entityId: row.id,
            action: 'CREATE',
            after: { title: row.title, date: fmtDay(row.date), worshipServiceId: row.worshipServiceId, eventId: row.eventId },
          },
          tx,
        );
        return row;
      }, ALBUM_TX);
    } catch (err) {
      // Dois voluntários pediram ao mesmo tempo: quem perdeu recebe o álbum do outro.
      if (source.worshipServiceId && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        await this.assertNoAlbum(user, source.worshipServiceId);
      }
      throw err;
    }
    return this.toDto(album, user, { photographers: true });
  }

  async get(user: AuthUser, id: string): Promise<MediaAlbumDto> {
    return this.toDto(await this.loadOrThrow(user.tenantId, id), user, { photographers: true });
  }

  async update(user: AuthUser, id: string, dto: UpdateAlbumDto): Promise<MediaAlbumDto> {
    const { tenantId } = user;
    const data: Prisma.MediaAlbumUncheckedUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.date !== undefined) data.date = parseDay(dto.date);
    if (dto.coverPhotoId !== undefined) data.coverPhotoId = dto.coverPhotoId;
    const album = await this.prisma.$transaction(async (tx) => {
      const before = await lockAlbum(tx, tenantId, id);
      if (before.status === 'CLOSED') throw notAllowedIn(before.status);
      if (dto.coverPhotoId) {
        const cover = await tx.mediaAlbumPhoto.findFirst({
          where: { id: dto.coverPhotoId, albumId: id, tenantId },
          select: { id: true },
        });
        if (!cover) throw new NotFoundException('Foto não encontrada neste álbum.');
      }
      if (Object.keys(data).length === 0) return before;
      const after = await tx.mediaAlbum.update({ where: { id }, data });
      const facts = (a: MediaAlbum) => ({ title: a.title, date: fmtDay(a.date), coverPhotoId: a.coverPhotoId });
      await this.audit.record(
        {
          tenantId,
          actor: { id: user.userId },
          module: MODULE,
          entityType: ENTITY,
          entityId: id,
          action: 'UPDATE',
          before: facts(before),
          after: facts(after),
        },
        tx,
      );
      return after;
    }, ALBUM_TX);
    return this.toDto(album, user, { photographers: true });
  }

  /** Só álbum vazio: sem foto, sem envio que ainda possa chegar e sem arquivo solto no lote. */
  async remove(user: AuthUser, id: string): Promise<void> {
    const { tenantId } = user;
    await this.prisma.$transaction(async (tx) => {
      const album = await lockAlbum(tx, tenantId, id);
      if (album.status === 'CLOSED') throw notAllowedIn(album.status);
      const photos = await tx.mediaAlbumPhoto.count({ where: { albumId: id } });
      const files = await tx.mediaAsset.count({
        where: { ...albumAssetsWhere(tenantId, id), OR: [liveUploadsWhere(), { status: { not: 'UPLOADING' } }] },
      });
      if (photos + files > 0) throw new ConflictException('Só um álbum vazio pode ser apagado.');
      await tx.mediaAlbum.deleteMany({ where: { id, tenantId } });
      // A coleção criada num destaque que depois saiu não fica vazia no acervo.
      if (album.collectionId) {
        await tx.mediaCollection.deleteMany({
          where: { id: album.collectionId, tenantId, assets: { none: {} }, children: { none: {} }, uploadLinks: { none: {} } },
        });
      }
      await this.audit.record(
        {
          tenantId,
          actor: { id: user.userId },
          module: MODULE,
          entityType: ENTITY,
          entityId: id,
          action: 'DELETE',
          before: { title: album.title, date: fmtDay(album.date), status: album.status },
        },
        tx,
      );
    }, ALBUM_TX);
  }

  async loadOrThrow(tenantId: string, albumId: string): Promise<MediaAlbum> {
    const album = await this.prisma.mediaAlbum.findFirst({ where: { id: albumId, tenantId } });
    if (!album) throw new NotFoundException(ALBUM_NOT_FOUND);
    return album;
  }

  /** Números de vários álbuns em três consultas agrupadas. */
  async countsFor(tenantId: string, albums: MediaAlbum[]): Promise<Map<string, AlbumTotals>> {
    const out = new Map<string, AlbumTotals>(
      albums.map((a) => [
        a.id,
        { photos: 0, uploading: 0, processing: 0, failed: 0, highlights: 0, excluded: 0, pendingDeletion: 0 },
      ]),
    );
    if (albums.length === 0) return out;
    const ids = albums.map((a) => a.id);
    const closed = albums.filter((a) => a.status === 'CLOSED').map((a) => a.id);
    const [photos, assets, pending] = await Promise.all([
      this.prisma.mediaAlbumPhoto.groupBy({
        by: ['albumId', 'highlight', 'excluded'],
        where: { tenantId, albumId: { in: ids } },
        _count: { _all: true },
      }),
      this.prisma.mediaAsset.groupBy({
        by: ['uploadBatchId', 'status'],
        where: {
          tenantId,
          source: 'ALBUM',
          uploadBatchId: { in: ids },
          OR: [liveUploadsWhere(), { status: { in: ['PROCESSING', 'FAILED'] } }],
        },
        _count: { _all: true },
      }),
      closed.length
        ? this.prisma.mediaAlbumPhoto.groupBy({
            by: ['albumId'],
            where: { tenantId, OR: closed.map((id) => closeDeletablePhotosWhere(id)) },
            _count: { _all: true },
          })
        : [],
    ]);
    for (const g of photos) {
      const c = out.get(g.albumId)!;
      c.photos += g._count._all;
      if (g.highlight) c.highlights += g._count._all;
      if (g.excluded) c.excluded += g._count._all;
    }
    for (const g of assets) {
      const c = out.get(g.uploadBatchId!)!;
      if (g.status === 'UPLOADING') c.uploading += g._count._all;
      if (g.status === 'PROCESSING') c.processing += g._count._all;
      if (g.status === 'FAILED') c.failed += g._count._all;
    }
    for (const g of pending) out.get(g.albumId)!.pendingDeletion = g._count._all;
    return out;
  }

  async toDto(album: MediaAlbum, user: AuthUser, opts?: { photographers?: boolean }): Promise<MediaAlbumDto> {
    const [dto] = await this.toDtos([album], user);
    if (opts?.photographers) dto.photographers = await this.photographers(album);
    return dto;
  }

  private async toDtos(albums: MediaAlbum[], user: AuthUser): Promise<MediaAlbumDto[]> {
    const [totals, covers, offers, recognitions] = await Promise.all([
      this.countsFor(user.tenantId, albums),
      this.covers(user.tenantId, albums),
      this.offerCounts(user.tenantId, albums),
      this.recognition.summaries(
        user.tenantId,
        albums.map((a) => a.id),
      ),
    ]);
    const access = mediaAccess(user);
    const now = new Date();
    return albums.map((a) => {
      const { pendingDeletion, ...counts } = totals.get(a.id)!;
      const recognition = recognitions.get(a.id) ?? null;
      return {
        id: a.id,
        title: a.title,
        date: fmtDay(a.date)!,
        source: a.worshipServiceId
          ? { type: 'WORSHIP_SERVICE', id: a.worshipServiceId }
          : a.eventId
            ? { type: 'EVENT', id: a.eventId }
            : null,
        status: a.status,
        displayState: albumDisplayState(
          { status: a.status, counts, closesAt: a.closesAt, pendingDeletion, recognitionStatus: recognition?.status },
          now,
        ),
        coverUrl: covers.get(a.id) ?? null,
        counts,
        uploadsClosedAt: a.uploadsClosedAt?.toISOString() ?? null,
        readyAt: a.readyAt?.toISOString() ?? null,
        closesAt: a.closesAt?.toISOString() ?? null,
        closedAt: a.closedAt?.toISOString() ?? null,
        closeStats: (a.closeStats as AlbumCloseStats | null) ?? null,
        recognition,
        createdBy: a.createdById ? { id: a.createdById, name: a.createdByName ?? '' } : null,
        createdAt: a.createdAt.toISOString(),
        freeRelease: a.freeRelease,
        offer: offers.get(a.id) ?? null,
        permissions: albumPermissions(access, { status: a.status, closesAt: a.closesAt, recognitionStatus: recognition?.status }, now),
      };
    });
  }

  /** Só dos que já foram publicados. */
  private async offerCounts(tenantId: string, albums: MediaAlbum[]): Promise<Map<string, AlbumOfferCounts>> {
    const ids = albums.filter((a) => a.publishedAt).map((a) => a.id);
    const out = new Map<string, AlbumOfferCounts>(ids.map((id) => [id, { packages: 0, viewed: 0, released: 0, removalRequests: 0 }]));
    if (ids.length === 0) return out;
    const where = { tenantId, albumId: { in: ids } };
    const [packages, viewed, removals] = await Promise.all([
      this.prisma.mediaPhotoPackage.groupBy({ by: ['albumId', 'status'], where, _count: { _all: true } }),
      this.prisma.mediaPhotoPackage.groupBy({ by: ['albumId'], where: { ...where, firstViewedAt: { not: null } }, _count: { _all: true } }),
      this.prisma.mediaAlbumPhoto.groupBy({ by: ['albumId'], where: { ...where, removalRequestedAt: { not: null } }, _count: { _all: true } }),
    ]);
    for (const g of packages) {
      const c = out.get(g.albumId)!;
      c.packages += g._count._all;
      if (g.status === 'RELEASED') c.released += g._count._all;
    }
    for (const g of viewed) out.get(g.albumId)!.viewed = g._count._all;
    for (const g of removals) out.get(g.albumId)!.removalRequests = g._count._all;
    return out;
  }

  private async photographers(album: MediaAlbum): Promise<{ id: string | null; name: string; photos: number }[]> {
    const groups = await this.prisma.mediaAsset.groupBy({
      by: ['uploadedById', 'uploadedByName'],
      where: { tenantId: album.tenantId, albumPhoto: { albumId: album.id } },
      _count: { _all: true },
    });
    return groups
      .map((g) => ({ id: g.uploadedById, name: g.uploadedByName ?? '', photos: g._count._all }))
      .sort((a, b) => b.photos - a.photos || a.name.localeCompare(b.name, 'pt-BR'));
  }

  /** Miniatura da capa escolhida; sem ela, do primeiro destaque; sem destaque, da primeira foto. */
  private async covers(tenantId: string, albums: MediaAlbum[]): Promise<Map<string, string | null>> {
    const chosenIds = albums.flatMap((a) => (a.coverPhotoId ? [a.coverPhotoId] : []));
    const chosen = chosenIds.length
      ? await this.prisma.mediaAlbumPhoto.findMany({
          where: { tenantId, id: { in: chosenIds } },
          select: { albumId: true, asset: { select: { thumbKey: true } } },
        })
      : [];
    const keys = new Map(chosen.map((p) => [p.albumId, p.asset.thumbKey]));
    const entries = await Promise.all(
      albums.map(async (a): Promise<[string, string | null]> => {
        let key = keys.get(a.id) ?? null;
        if (!key) {
          const first = await this.prisma.mediaAlbumPhoto.findFirst({
            where: { tenantId, albumId: a.id, asset: { thumbKey: { not: null } } },
            orderBy: [{ highlight: 'desc' }, ...ALBUM_PHOTO_ORDER],
            select: { asset: { select: { thumbKey: true } } },
          });
          key = first?.asset.thumbKey ?? null;
        }
        return [a.id, key ? await this.storage.getStableSignedUrl(key).catch(() => null) : null];
      }),
    );
    return new Map(entries);
  }

  private async sourceOf(
    tenantId: string,
    dto: CreateAlbumDto,
  ): Promise<{ title: string; date: Date; worshipServiceId: string | null; eventId: string | null }> {
    const loose = dto.title !== undefined || dto.date !== undefined;
    if ([!!dto.worshipServiceId, !!dto.eventId, loose].filter(Boolean).length !== 1) {
      throw new BadRequestException('Escolha um culto, um evento ou informe título e data.');
    }
    if (dto.worshipServiceId) {
      const s = await this.prisma.worshipService.findFirst({
        where: { id: dto.worshipServiceId, tenantId },
        select: { id: true, name: true, date: true, startTime: true },
      });
      if (!s) throw new NotFoundException('Culto não encontrado.');
      return { title: albumTitleFromService(s), date: s.date, worshipServiceId: s.id, eventId: null };
    }
    if (dto.eventId) {
      const e = await this.prisma.event.findFirst({
        where: { id: dto.eventId, tenantId },
        select: { id: true, title: true, date: true },
      });
      if (!e) throw new NotFoundException('Evento não encontrado.');
      return { title: e.title.slice(0, ALBUM_TITLE_MAX), date: e.date, worshipServiceId: null, eventId: e.id };
    }
    if (!dto.title || !dto.date) throw new BadRequestException('O álbum avulso precisa de título e data.');
    return { title: dto.title, date: parseDay(dto.date), worshipServiceId: null, eventId: null };
  }

  private async assertNoAlbum(user: AuthUser, worshipServiceId: string): Promise<void> {
    const album = await this.prisma.mediaAlbum.findFirst({ where: { tenantId: user.tenantId, worshipServiceId } });
    if (!album) return;
    throw new ConflictException({
      code: 'ALBUM_EXISTS',
      message: 'Este culto já tem álbum.',
      album: await this.toDto(album, user),
    });
  }
}
