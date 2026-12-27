import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { MediaAlbum, MediaPhotoPackage, Prisma } from '@prisma/client';
import { PrismaService } from '../../../../prisma/prisma.service';
import { AuditService } from '../../../audit/audit.service';
import { fmtDay } from '../../../ledger/core/ledger-dates';
import { MembersSettingsService } from '../../../members/members-settings.service';
import { SITE_ACTOR } from '../../../members/members.shared';
import type { ReadySiteIdentity, SiteIdentity, SiteState } from '../../../members/site/site-identity';
import { assertSelfService, selfServiceOf } from '../../../members/site/site-rules';
import { PrivateStorageService } from '../../../storage/private-storage.service';
import { lockAlbum, lockAlbumRow } from '../album-lock';
import { AlbumPhotosService } from '../album-photos.service';
import { ALBUM_PHOTO_ORDER, CURATION_STATUSES } from '../album-rules';
import { PHOTO_INCLUDE } from '../album.types';
import { firstNameOf, MediaPhotoNoticesService } from '../offer/media-photo-notices.service';
import { MediaPhotoOrdersService, type PhotoOrderView } from '../offer/media-photo-orders.service';
import { MediaPhotoPackagesService } from '../offer/media-photo-packages.service';
import { MediaPhotoZipService, type ZipStatus } from '../offer/media-photo-zip.service';
import { DEFAULT_CONTRIBUTION_TEXT, PHOTO_OFFER } from '../offer/photo-offer.constants';
import { ALBUM_TX } from '../photos.constants';
import { PhotoSettingsService } from '../photo-settings.service';

type Package = MediaPhotoPackage & { album: MediaAlbum };
type SitePackageStatus = 'OFFERED' | 'RELEASED';

export type SiteEnrollmentView = {
  status: 'NONE' | 'PENDING_REVIEW' | 'ACTIVE' | 'REJECTED';
  rejectReason: string | null;
  updatedAt: string | null;
};
export type SiteMeView = {
  state: SiteState;
  member: { firstName: string } | null;
  enrollment: SiteEnrollmentView | null;
  term: { version: string; text: string } | null;
  needsBirthDate: boolean;
  isMinor: boolean;
  albums: {
    albumId: string;
    title: string;
    date: string;
    coverUrl: string;
    photos: number;
    status: SitePackageStatus;
    closesAt: string | null;
    downloadUntil: string | null;
  }[];
};
export type SiteAlbumPhoto = { id: string; previewUrl: string | null; viewUrl: string | null; width: number | null; height: number | null };
export type SiteAlbumView = {
  albumId: string;
  title: string;
  date: string;
  status: SitePackageStatus;
  closesAt: string | null;
  downloadUntil: string | null;
  photos: SiteAlbumPhoto[];
  offer: { minCents: number; maxCents: number; stepCents: number; defaultCents: number; contributionText: string; needsCpf: boolean } | null;
  pendingOrder: PhotoOrderView | null;
  zip: { status: ZipStatus } | null;
};

/** O que `PrivateStorageService.getDownloadUrl` assina. */
const DOWNLOAD_MS = 5 * 60_000;
const NOT_FOUND = 'Fotos não encontradas.';
const PHOTO_SELECT = {
  id: true,
  asset: { select: { originalName: true, width: true, height: true, storageKey: true, webKey: true, watermarkKey: true } },
} as const satisfies Prisma.MediaAlbumPhotoSelect;
type Photo = Prisma.MediaAlbumPhotoGetPayload<{ select: typeof PHOTO_SELECT }>;

const dayInSaoPaulo = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

/** Lado maior da prévia com marca e da versão web. */
const FIT = { OFFERED: 1280, RELEASED: 1600 } as const;
function fit(width: number | null, height: number | null, max: number): { width: number | null; height: number | null } {
  if (!width || !height) return { width: null, height: null };
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

const notReleased = () =>
  new ForbiddenException({ code: 'NOT_RELEASED', message: 'Estas fotos ainda não foram liberadas para baixar.' });

/**
 * "Minhas fotos" para o servidor do site. A pessoa é sempre a da identidade: nenhuma leitura aceita
 * id de ficha ou de pacote, e foto fora do pacote dela não existe (404).
 */
@Injectable()
export class SitePhotosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly packages: MediaPhotoPackagesService,
    private readonly orders: MediaPhotoOrdersService,
    private readonly notices: MediaPhotoNoticesService,
    private readonly photos: AlbumPhotosService,
    private readonly settings: PhotoSettingsService,
    private readonly memberSettings: MembersSettingsService,
    private readonly audit: AuditService,
    private readonly storage: PrivateStorageService,
    private readonly zips: MediaPhotoZipService,
  ) {}

  async me(who: SiteIdentity): Promise<SiteMeView> {
    const { state, member, tenant } = who;
    if (state !== 'READY' || !member) {
      return { state, member: null, enrollment: null, term: null, needsBirthDate: false, isMinor: false, albums: [] };
    }
    const selfService = selfServiceOf(member.birthDate);
    const isMinor = selfService === 'MINOR';
    const [term, albums] = await Promise.all([
      this.memberSettings.currentTerm(tenant.id, 'PHOTO_SEARCH'),
      isMinor ? [] : this.albumsOf(tenant.id, member.id),
    ]);
    return {
      state,
      member: { firstName: firstNameOf(member) },
      enrollment: { status: 'NONE', rejectReason: null, updatedAt: null },
      term,
      needsBirthDate: selfService === 'BIRTH_DATE_REQUIRED',
      isMinor,
      albums,
    };
  }

  async album(who: ReadySiteIdentity, albumId: string): Promise<SiteAlbumView> {
    const pkg = await this.packageOf(who, albumId);
    const photos = await this.photosOf(pkg);
    if (photos.length === 0 || this.expired(pkg)) throw new NotFoundException(NOT_FOUND);
    const offered = pkg.status === 'OFFERED';
    if (!pkg.firstViewedAt) {
      await this.prisma.mediaPhotoPackage.updateMany({ where: { id: pkg.id, firstViewedAt: null }, data: { firstViewedAt: new Date() } });
    }
    return {
      albumId,
      title: pkg.album.title,
      date: fmtDay(pkg.album.date)!,
      status: pkg.status as SitePackageStatus,
      closesAt: pkg.album.closesAt?.toISOString() ?? null,
      downloadUntil: pkg.downloadUntil?.toISOString() ?? null,
      photos: await Promise.all(photos.map((p) => this.photoView(pkg, p))),
      offer: offered
        ? {
            ...PHOTO_OFFER,
            contributionText: (await this.settings.get(pkg.tenantId)).contributionText || DEFAULT_CONTRIBUTION_TEXT,
            needsCpf: !who.member.cpf,
          }
        : null,
      pendingOrder: offered ? await this.orders.pendingView(pkg.id) : null,
      zip: offered ? null : { status: await this.zips.state(pkg) },
    };
  }

  /** Original com o nome do arquivo. Só de pacote liberado e dentro do prazo. */
  async download(who: ReadySiteIdentity, albumId: string, photoId: string): Promise<{ url: string; fileName: string; expiresAt: string }> {
    const pkg = await this.releasedPackage(who, albumId);
    const photo = await this.photoOf(pkg, photoId);
    const fileName = photo.asset.originalName;
    const expiresAt = new Date(Date.now() + DOWNLOAD_MS).toISOString();
    const url = await this.storage.getDownloadUrl(photo.asset.storageKey, fileName);
    await this.countDownload(pkg);
    return { url, fileName, expiresAt };
  }

  /** Pede o arquivo único ou, se já está pronto, devolve o link de 5 minutos. */
  async zip(who: ReadySiteIdentity, albumId: string): Promise<{ status: 'BUILDING' | 'READY'; url?: string }> {
    const pkg = await this.releasedPackage(who, albumId);
    const out = await this.zips.request(pkg);
    if (out.status === 'READY') await this.countDownload(pkg);
    return out;
  }

  /** Pacote da pessoa, liberado e no prazo; senão 403 `NOT_RELEASED`. */
  private async releasedPackage(who: ReadySiteIdentity, albumId: string): Promise<Package> {
    const pkg = await this.packageOf(who, albumId);
    if (pkg.status !== 'RELEASED' || this.expired(pkg)) throw notReleased();
    return pkg;
  }

  /** Conta todo download; a auditoria registra o primeiro do dia. */
  private async countDownload(pkg: MediaPhotoPackage): Promise<void> {
    const now = new Date();
    await this.prisma.mediaPhotoPackage.update({ where: { id: pkg.id }, data: { downloads: { increment: 1 }, lastDownloadAt: now } });
    if (pkg.lastDownloadAt && dayInSaoPaulo(pkg.lastDownloadAt) === dayInSaoPaulo(now)) return;
    await this.audit.record({
      tenantId: pkg.tenantId,
      actor: SITE_ACTOR,
      module: 'media',
      entityType: 'MediaPhotoPackage',
      entityId: pkg.id,
      action: 'DOWNLOAD',
      meta: { albumId: pkg.albumId, memberId: pkg.memberId },
    });
  }

  /** A ligação fica recusada pela própria pessoa, e a foto sai do pacote na hora. */
  async notMe(who: ReadySiteIdentity, albumId: string, photoId: string): Promise<{ photos: number }> {
    const pkg = await this.packageOf(who, albumId);
    await this.photoOf(pkg, photoId);
    const { tenantId, memberId } = pkg;
    await this.prisma.$transaction(async (tx) => {
      await lockAlbumRow(tx, albumId);
      const match = await tx.mediaPersonMatch.findFirst({ where: { tenantId, albumPhotoId: photoId, memberId }, select: { id: true } });
      if (match) {
        await tx.mediaPersonMatch.update({
          where: { id: match.id },
          data: { status: 'REJECTED', rejectedBy: 'MEMBER', decidedAt: new Date(), decidedById: null, decidedByName: null },
        });
      }
      await this.dropItem(tx, pkg.id, photoId);
      await this.audit.record(
        {
          tenantId,
          actor: SITE_ACTOR,
          module: 'media',
          entityType: 'MediaPersonMatch',
          entityId: match?.id ?? photoId,
          action: 'NOT_ME',
          meta: { albumId, photoId, memberId },
        },
        tx,
      );
    }, ALBUM_TX);
    return this.remaining(pkg);
  }

  /**
   * A foto sai da oferta de todos, como na exclusão em lote, e do pacote de quem pediu. Quem já a
   * recebeu continua com ela até a coordenação decidir.
   */
  async requestRemoval(who: ReadySiteIdentity, albumId: string, photoId: string, note?: string): Promise<{ photos: number }> {
    const pkg = await this.packageOf(who, albumId);
    await this.photoOf(pkg, photoId);
    const { tenantId, memberId, album } = pkg;
    const { fullName } = who.member;
    const mark = async (tx: Prisma.TransactionClient) => {
      const { count } = await tx.mediaAlbumPhoto.updateMany({
        where: { id: photoId, albumId, tenantId },
        data: { removalRequestedAt: new Date(), removalRequestedById: memberId, removalNote: note?.trim() || null },
      });
      if (count === 0) throw new NotFoundException(NOT_FOUND);
      await this.dropItem(tx, pkg.id, photoId);
      await this.notices.enqueue(tenantId, { kind: 'REMOVAL_REQUEST', albumId, memberName: fullName }, tx);
      await this.audit.record(
        {
          tenantId,
          actor: SITE_ACTOR,
          module: 'media',
          entityType: 'MediaAlbumPhoto',
          entityId: photoId,
          action: 'REMOVAL_REQUEST',
          meta: { albumId, memberId },
        },
        tx,
      );
    };
    const rows = await this.prisma.mediaAlbumPhoto.findMany({ where: { id: photoId, albumId, tenantId }, include: PHOTO_INCLUDE });
    const actor = { id: null, name: `Pedido de ${fullName}`.slice(0, 255) };
    // Encerrado, não há mais oferta de onde tirar.
    const changed = CURATION_STATUSES.EXCLUDE.includes(album.status)
      ? await this.photos.applyExclude({ album, photos: rows, actor, dto: { ids: [photoId], action: 'EXCLUDE', reason: 'OTHER' } }, mark)
      : 0;
    if (changed === 0) {
      await this.prisma.$transaction(async (tx) => {
        const { status } = await lockAlbum(tx, tenantId, albumId);
        if (status !== album.status) throw new ConflictException('O álbum acabou de mudar. Tente de novo.');
        await mark(tx);
      }, ALBUM_TX);
    }
    return this.remaining(pkg);
  }

  // ---------- apoio ----------

  private async albumsOf(tenantId: string, memberId: string): Promise<SiteMeView['albums']> {
    const packages = await this.prisma.mediaPhotoPackage.findMany({
      where: {
        tenantId,
        memberId,
        OR: [
          { status: 'OFFERED', album: { status: 'PUBLISHED' } },
          { status: 'RELEASED', downloadUntil: { gt: new Date() } },
        ],
      },
      include: { album: true },
      orderBy: [{ album: { date: 'desc' } }, { createdAt: 'desc' }, { id: 'asc' }],
    });
    const rows = await Promise.all(
      packages.map(async (pkg) => {
        const photos = await this.photosOf(pkg);
        if (photos.length === 0) return [];
        // A capa é uma foto da própria pessoa: a do álbum pode mostrar outra gente.
        const cover = await this.photoView(pkg, photos[0]);
        return [
          {
            albumId: pkg.albumId,
            title: pkg.album.title,
            date: fmtDay(pkg.album.date)!,
            coverUrl: (cover.previewUrl ?? cover.viewUrl)!,
            photos: photos.length,
            status: pkg.status as SitePackageStatus,
            closesAt: pkg.album.closesAt?.toISOString() ?? null,
            downloadUntil: pkg.downloadUntil?.toISOString() ?? null,
          },
        ];
      }),
    );
    return rows.flat();
  }

  private async packageOf(who: ReadySiteIdentity, albumId: string): Promise<Package> {
    if (selfServiceOf(who.member.birthDate) === 'MINOR') assertSelfService(who.member);
    const pkg = await this.prisma.mediaPhotoPackage.findFirst({
      where: {
        tenantId: who.tenant.id,
        memberId: who.member.id,
        albumId,
        OR: [{ status: 'OFFERED', album: { status: 'PUBLISHED' } }, { status: 'RELEASED' }],
      },
      include: { album: true },
    });
    if (!pkg) throw new NotFoundException(NOT_FOUND);
    return pkg;
  }

  private expired(pkg: MediaPhotoPackage): boolean {
    return pkg.status === 'RELEASED' && (!pkg.downloadUntil || pkg.downloadUntil <= new Date());
  }

  /** Fotos do pacote que têm o arquivo que a situação dele permite mostrar. */
  private async photosOf(pkg: MediaPhotoPackage): Promise<Photo[]> {
    const ids = await this.packages.photoIds(pkg);
    if (ids.length === 0) return [];
    const rows = await this.prisma.mediaAlbumPhoto.findMany({
      where: { id: { in: ids }, tenantId: pkg.tenantId },
      select: PHOTO_SELECT,
      orderBy: ALBUM_PHOTO_ORDER,
    });
    return rows.filter((p) => this.keyFor(pkg, p) !== null);
  }

  private async photoOf(pkg: MediaPhotoPackage, photoId: string): Promise<Photo> {
    const photo = (await this.photosOf(pkg)).find((p) => p.id === photoId);
    if (!photo) throw new NotFoundException('Foto não encontrada.');
    return photo;
  }

  /** O único lugar que decide qual arquivo a tela mostra: sem liberar, só a prévia com marca. */
  private keyFor(pkg: MediaPhotoPackage, photo: Photo): string | null {
    return pkg.status === 'RELEASED' ? photo.asset.webKey : photo.asset.watermarkKey;
  }

  private async photoView(pkg: MediaPhotoPackage, photo: Photo): Promise<SiteAlbumPhoto> {
    const status = pkg.status as SitePackageStatus;
    const url = await this.storage.getStableSignedUrl(this.keyFor(pkg, photo)!);
    return {
      id: photo.id,
      previewUrl: status === 'OFFERED' ? url : null,
      viewUrl: status === 'RELEASED' ? url : null,
      ...fit(photo.asset.width, photo.asset.height, FIT[status]),
    };
  }

  private async dropItem(tx: Prisma.TransactionClient, packageId: string, albumPhotoId: string): Promise<void> {
    const { count } = await tx.mediaPhotoPackageItem.deleteMany({ where: { packageId, albumPhotoId } });
    if (count > 0) await this.packages.discardZip(tx, [packageId]);
  }

  /** Sem foto nenhuma, o pacote oferecido some e o PIX pendente é cancelado: ninguém paga por nada. */
  private async remaining(pkg: MediaPhotoPackage): Promise<{ photos: number }> {
    const photos = (await this.photosOf(pkg)).length;
    if (photos === 0 && pkg.status === 'OFFERED') await this.packages.pruneEmptyForMember(pkg.tenantId, pkg.memberId);
    return { photos };
  }
}
