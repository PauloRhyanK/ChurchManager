import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { MediaPhotoOrder, MediaPhotoPackageStatus, MediaPhotoReleaseReason, Prisma } from '@prisma/client';
import { type Paged, pageArgs, toPaged } from '../../../../common/pagination';
import { PrismaService } from '../../../../prisma/prisma.service';
import { AuditService } from '../../../audit/audit.service';
import type { AuthUser } from '../../../auth/auth-user';
import { mediaAccess } from '../../access/media-access';
import { MediaUploadService } from '../../upload/media-upload.service';
import { lockAlbum } from '../album-lock';
import { ALBUM_TRANSITIONS, notAllowedIn, photoViewWhere } from '../album-rules';
import type { MediaAlbumDto } from '../album.types';
import { AlbumsService } from '../albums.service';
import { ALBUM_TX } from '../photos.constants';
import type { PackagesQueryDto } from './dto/offer.dto';
import { MediaPhotoNoticesService } from './media-photo-notices.service';
import { MediaPhotoPackagesService } from './media-photo-packages.service';

export type AlbumOfferSummary = {
  /** Pessoas com foto confirmada na oferta, com ou sem pacote. */
  people: number;
  toNotify: number;
  packages: number;
  viewed: number;
  released: Record<MediaPhotoReleaseReason, number>;
  removalRequests: number;
  duplicatePayments: number;
  /** Pago e sem foto para entregar: a coordenação devolve o valor. */
  undelivered: number;
  refunded: number;
  /** Só para a coordenação. */
  totalCents?: number;
};

export type PackageRow = {
  id: string;
  member: { id: string; name: string };
  photos: number;
  status: MediaPhotoPackageStatus;
  releaseReason: MediaPhotoReleaseReason | null;
  /** Da liberação; oferecido, da criação. */
  date: string;
  noticeSentAt: string | null;
  firstViewedAt: string | null;
  payment: { state: 'PENDING' | 'PAID' | 'REFUNDED'; duplicate: boolean; amountCents?: number } | null;
};

const RESEND_AFTER_MS = 24 * 3_600_000;
const PACKAGE_NOT_FOUND = 'Pacote não encontrado neste álbum.';
const MEMBER = { select: { id: true, fullName: true, socialName: true } } as const;
type PackageWithMember = Prisma.MediaPhotoPackageGetPayload<{ include: { member: typeof MEMBER } }>;

/** Publicar o álbum e acompanhar a oferta no painel. Dinheiro só aparece para a coordenação. */
@Injectable()
export class MediaAlbumOfferService {
  private readonly logger = new Logger(MediaAlbumOfferService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly albums: AlbumsService,
    private readonly packages: MediaPhotoPackagesService,
    private readonly notices: MediaPhotoNoticesService,
    private readonly uploads: MediaUploadService,
    private readonly audit: AuditService,
  ) {}

  /** Reconhecimento que falhou não impede: valem as marcações à mão. */
  async publish(user: AuthUser, albumId: string): Promise<MediaAlbumDto> {
    this.assertCoordinator(user);
    const { tenantId } = user;
    await this.prisma.$transaction(async (tx) => {
      const album = await lockAlbum(tx, tenantId, albumId);
      const { from, to } = ALBUM_TRANSITIONS.PUBLISH;
      if (!from.includes(album.status)) throw new ConflictException('O álbum precisa estar Pronto para publicar.');
      const running = await tx.mediaAlbumRecognition.count({ where: { tenantId, albumId, status: { in: ['INDEXING', 'MATCHING'] } } });
      if (running > 0) throw new ConflictException('O reconhecimento ainda está rodando.');
      const now = new Date();
      if (!album.closesAt || album.closesAt <= now) throw new ConflictException('O prazo de guarda já venceu.');
      await tx.mediaAlbum.update({ where: { id: albumId }, data: { status: to, publishedAt: now } });
      await this.record(tx, user, albumId, 'PUBLISH', { closesAt: album.closesAt.toISOString() });
    }, ALBUM_TX);
    // Já publicado: se os pacotes falharem agora, a rotina os cria em minutos.
    await this.packages
      .syncAlbum(tenantId, albumId)
      .catch((err: Error) => this.logger.error(`Álbum ${albumId} publicado; pacotes ficaram para a rotina: ${err.message}`));
    return this.albums.get(user, albumId);
  }

  async setFree(user: AuthUser, albumId: string, free: boolean): Promise<MediaAlbumDto> {
    this.assertCoordinator(user);
    const { tenantId } = user;
    await this.prisma.$transaction(async (tx) => {
      const album = await lockAlbum(tx, tenantId, albumId);
      if (album.status !== 'READY' && album.status !== 'PUBLISHED') throw notAllowedIn(album.status);
      await tx.mediaAlbum.update({ where: { id: albumId }, data: { freeRelease: free } });
    }, ALBUM_TX);
    const released = free ? await this.packages.releaseFree(tenantId, albumId, { id: user.userId }) : 0;
    await this.record(undefined, user, albumId, 'FREE_RELEASE', { free, released });
    return this.albums.get(user, albumId);
  }

  async summary(user: AuthUser, albumId: string): Promise<AlbumOfferSummary> {
    const { tenantId } = user;
    await this.albums.loadOrThrow(tenantId, albumId);
    const where = { tenantId, albumId };
    const [people, groups, viewed, removalRequests, orders, empty] = await Promise.all([
      this.packages.photosByMember(this.prisma, tenantId, albumId).then((m) => [...m.keys()]),
      this.prisma.mediaPhotoPackage.groupBy({ by: ['status', 'releaseReason'], where, _count: { _all: true } }),
      this.prisma.mediaPhotoPackage.count({ where: { ...where, firstViewedAt: { not: null } } }),
      this.prisma.mediaAlbumPhoto.count({ where: { tenantId, ...photoViewWhere(albumId, 'removalRequested') } }),
      this.prisma.mediaPhotoOrder.findMany({ where: { tenantId, status: 'CONFIRMED', package: { albumId } } }),
      this.prisma.mediaPhotoPackage.findMany({
        where: { ...where, status: 'RELEASED', items: { none: {} }, OR: [{ downloadUntil: null }, { downloadUntil: { gt: new Date() } }] },
        select: { id: true },
      }),
    ]);
    const [allowed, withEmail, refunded] = await Promise.all([
      this.notices.notifiable(tenantId, people),
      this.prisma.member.findMany({ where: { tenantId, id: { in: people }, email: { not: null } }, select: { id: true } }),
      this.refundedOrders(tenantId, orders),
    ]);
    const released: AlbumOfferSummary['released'] = { PAID: 0, FREE_ALBUM: 0, COURTESY: 0 };
    for (const g of groups) if (g.status === 'RELEASED' && g.releaseReason) released[g.releaseReason] += g._count._all;
    const withoutPhotos = new Set(empty.map((p) => p.id));
    const kept = orders.filter((o) => !refunded.has(o.id));
    return {
      people: people.length,
      toNotify: withEmail.filter((m) => allowed.has(m.id)).length,
      packages: groups.reduce((n, g) => n + g._count._all, 0),
      viewed,
      released,
      removalRequests,
      duplicatePayments: kept.filter((o) => o.duplicate).length,
      undelivered: kept.filter((o) => !o.duplicate && withoutPhotos.has(o.packageId)).length,
      refunded: refunded.size,
      ...(mediaAccess(user).isAdmin ? { totalCents: kept.reduce((n, o) => n + o.amountCents, 0) } : {}),
    };
  }

  async listPackages(user: AuthUser, albumId: string, q: PackagesQueryDto): Promise<Paged<PackageRow>> {
    const { tenantId } = user;
    await this.albums.loadOrThrow(tenantId, albumId);
    const named = q.q ? { contains: q.q, mode: 'insensitive' as const } : null;
    const where: Prisma.MediaPhotoPackageWhereInput = {
      tenantId,
      albumId,
      ...(q.status ? { status: q.status } : {}),
      ...(named ? { member: { OR: [{ fullName: named }, { socialName: named }] } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.mediaPhotoPackage.findMany({
        where,
        include: { member: MEMBER },
        orderBy: [{ member: { fullName: 'asc' } }, { id: 'asc' }],
        ...pageArgs(q),
      }),
      this.prisma.mediaPhotoPackage.count({ where }),
    ]);
    return toPaged(await this.toRows(user, rows), total, q);
  }

  /** Libera sem contribuição, com o motivo registrado. */
  async courtesy(user: AuthUser, albumId: string, packageId: string, note: string): Promise<PackageRow> {
    this.assertCoordinator(user);
    const { tenantId } = user;
    const by = await this.uploads.uploader(user);
    await this.prisma.$transaction(async (tx) => {
      const album = await lockAlbum(tx, tenantId, albumId);
      const pkg = await tx.mediaPhotoPackage.findFirst({ where: { id: packageId, tenantId, albumId } });
      if (!pkg) throw new NotFoundException(PACKAGE_NOT_FOUND);
      if (album.status !== 'PUBLISHED') throw notAllowedIn(album.status);
      if (pkg.status !== 'OFFERED') throw new ConflictException('Este pacote já não está só oferecido. Recarregue a página.');
      if ((await this.packages.photoIds(pkg, tx)).length === 0) throw new ConflictException('Este pacote está sem fotos.');
      await this.packages.release(tx, packageId, { reason: 'COURTESY', by, note });
    }, ALBUM_TX);
    return this.row(user, albumId, packageId);
  }

  /** No máximo um por dia por pacote. A marca vem antes do envio: dois cliques mandam um e-mail. */
  async resendNotice(user: AuthUser, albumId: string, packageId: string): Promise<{ queued: true }> {
    const { tenantId } = user;
    const pkg = await this.prisma.mediaPhotoPackage.findFirst({
      where: { id: packageId, tenantId, albumId },
      include: { album: { select: { status: true } }, member: { select: { email: true } } },
    });
    if (!pkg) throw new NotFoundException(PACKAGE_NOT_FOUND);
    const now = new Date();
    const live =
      pkg.status === 'OFFERED' ? pkg.album.status === 'PUBLISHED' : pkg.status === 'RELEASED' && !!pkg.downloadUntil && pkg.downloadUntil > now;
    if (!live) throw new ConflictException('Estas fotos não estão mais disponíveis.');
    if (pkg.releaseReason !== 'PAID' && !(await this.notices.canNotify(tenantId, pkg.memberId))) {
      throw new ConflictException('Esta pessoa não autorizou avisos por e-mail.');
    }
    if (!pkg.member.email) throw new ConflictException('A ficha desta pessoa não tem e-mail.');
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.mediaPhotoPackage.updateMany({
        where: { id: packageId, OR: [{ noticeSentAt: null }, { noticeSentAt: { lt: new Date(now.getTime() - RESEND_AFTER_MS) } }] },
        data: { noticeSentAt: now },
      });
      if (count === 0) throw new ConflictException('O aviso já foi enviado hoje.');
      await this.notices.enqueue(tenantId, { kind: pkg.status === 'RELEASED' ? 'RELEASED' : 'OFFER', packageId }, tx);
    }, ALBUM_TX);
    return { queued: true };
  }

  // ---------- apoio ----------

  private assertCoordinator(user: AuthUser): void {
    if (!mediaAccess(user).isAdmin) throw new ForbiddenException('Só a coordenação pode fazer isso.');
  }

  private async row(user: AuthUser, albumId: string, packageId: string): Promise<PackageRow> {
    const pkg = await this.prisma.mediaPhotoPackage.findFirstOrThrow({
      where: { id: packageId, tenantId: user.tenantId, albumId },
      include: { member: MEMBER },
    });
    return (await this.toRows(user, [pkg]))[0];
  }

  private async toRows(user: AuthUser, rows: PackageWithMember[]): Promise<PackageRow[]> {
    const { isAdmin } = mediaAccess(user);
    const orders = await this.prisma.mediaPhotoOrder.findMany({
      where: { tenantId: user.tenantId, packageId: { in: rows.map((r) => r.id) }, status: { in: ['PENDING', 'CONFIRMED'] } },
      orderBy: { createdAt: 'desc' },
    });
    const refunded = await this.refundedOrders(user.tenantId, orders);
    return Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        member: { id: r.member.id, name: r.member.socialName || r.member.fullName },
        photos: (await this.packages.photoIds(r)).length,
        status: r.status,
        releaseReason: r.releaseReason,
        date: (r.releasedAt ?? r.createdAt).toISOString(),
        noticeSentAt: r.noticeSentAt?.toISOString() ?? null,
        firstViewedAt: r.firstViewedAt?.toISOString() ?? null,
        payment: paymentOf(orders.filter((o) => o.packageId === r.id), refunded, isAdmin),
      })),
    );
  }

  /** Pedidos pagos cuja transação deixou de estar confirmada: o dinheiro voltou para a pessoa. */
  private async refundedOrders(tenantId: string, orders: MediaPhotoOrder[]): Promise<Set<string>> {
    const paid = orders.filter((o) => o.status === 'CONFIRMED' && o.transactionId);
    const live = await this.prisma.financialTransaction.findMany({
      where: { tenantId, id: { in: paid.map((o) => o.transactionId!) }, status: 'CONFIRMED' },
      select: { id: true },
    });
    const confirmed = new Set(live.map((t) => t.id));
    return new Set(paid.filter((o) => !confirmed.has(o.transactionId!)).map((o) => o.id));
  }

  private record(tx: Prisma.TransactionClient | undefined, user: AuthUser, albumId: string, action: string, meta: Prisma.InputJsonObject): Promise<void> {
    return this.audit.record(
      { tenantId: user.tenantId, actor: { id: user.userId }, module: 'media', entityType: 'MediaAlbum', entityId: albumId, action, meta },
      tx,
    );
  }
}

/** O que resta pago vale mais que o devolvido, e os dois mais que o pendente. O valor soma o que está naquele estado. */
function paymentOf(orders: MediaPhotoOrder[], refunded: Set<string>, showAmount: boolean): PackageRow['payment'] {
  const confirmed = orders.filter((o) => o.status === 'CONFIRMED');
  const paid = confirmed.filter((o) => !refunded.has(o.id));
  const back = confirmed.filter((o) => refunded.has(o.id));
  const pending = orders.filter((o) => o.status === 'PENDING');
  const [state, group] = paid.length ? (['PAID', paid] as const) : back.length ? (['REFUNDED', back] as const) : (['PENDING', pending] as const);
  if (group.length === 0) return null;
  return {
    state,
    duplicate: group.some((o) => o.duplicate),
    ...(showAmount ? { amountCents: group.reduce((n, o) => n + o.amountCents, 0) } : {}),
  };
}
