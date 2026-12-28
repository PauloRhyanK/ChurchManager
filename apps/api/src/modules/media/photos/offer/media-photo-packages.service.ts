import { ConflictException, Injectable } from '@nestjs/common';
import type { MediaPhotoOrderStatus, MediaPhotoPackage, MediaPhotoReleaseReason, Prisma } from '@prisma/client';
import { PrismaService } from '../../../../prisma/prisma.service';
import { AuditService, type AuditActor } from '../../../audit/audit.service';
import { AsaasClient } from '../../../financial/asaas/asaas.client';
import { addMonths } from '../../../ledger/core/ledger-dates';
import { PrivateStorageService } from '../../../storage/private-storage.service';
import { TenantCredentialsService } from '../../../tenants/tenant-credentials.service';
import { MediaJobsService } from '../../worker/media-jobs.service';
import { lockAlbum, lockAlbumRow } from '../album-lock';
import { ALBUM_PHOTO_ORDER, photoViewWhere } from '../album-rules';
import { isAdult } from '../faces/face-rules';
import { ALBUM_TX } from '../photos.constants';
import { MediaPhotoNoticesService } from './media-photo-notices.service';
import { JOB_CANCEL_PHOTO_CHARGE, JOB_DROP_PHOTO_ZIP, PHOTO_DOWNLOAD_MONTHS } from './photo-offer.constants';

type Tx = Prisma.TransactionClient;
export type ReleaseInput = {
  reason: MediaPhotoReleaseReason;
  /** Quem deu a cortesia. */
  by?: { id: string; name: string };
  note?: string;
  /** O pedido que pagou: não é cancelado junto com os outros pendentes. */
  keepOrderId?: string;
  actor?: AuditActor | null;
};

/** Fotos confirmadas da pessoa que estão na oferta: o conteúdo de um pacote oferecido. */
export function offeredToMemberWhere(tenantId: string, albumId: string, memberId?: string): Prisma.MediaAlbumPhotoWhereInput {
  return { tenantId, ...photoViewWhere(albumId, 'offered'), personMatches: { some: { status: 'CONFIRMED', ...(memberId ? { memberId } : {}) } } };
}

/**
 * Pacotes de fotos: um por pessoa e por álbum. O oferecido é calculado das ligações confirmadas; ao
 * liberar, as fotos viram itens, porque o encerramento do álbum apaga as ligações. Toda escrita
 * tranca primeiro o álbum, como na curadoria e no encerramento.
 */
@Injectable()
export class MediaPhotoPackagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: MediaJobsService,
    private readonly notices: MediaPhotoNoticesService,
    private readonly audit: AuditService,
    private readonly storage: PrivateStorageService,
    private readonly asaas: AsaasClient,
    private readonly credentials: TenantCredentialsService,
  ) {}

  async offeredPhotoIds(tenantId: string, albumId: string, memberId: string, db: Tx = this.prisma): Promise<string[]> {
    const rows = await db.mediaAlbumPhoto.findMany({
      where: offeredToMemberWhere(tenantId, albumId, memberId),
      orderBy: ALBUM_PHOTO_ORDER,
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  /** O que o pacote contém agora, na ordem do álbum. */
  async photoIds(
    pkg: Pick<MediaPhotoPackage, 'id' | 'tenantId' | 'albumId' | 'memberId' | 'status'>,
    db: Tx = this.prisma,
  ): Promise<string[]> {
    if (pkg.status === 'OFFERED') return this.offeredPhotoIds(pkg.tenantId, pkg.albumId, pkg.memberId, db);
    if (pkg.status !== 'RELEASED') return [];
    const rows = await db.mediaAlbumPhoto.findMany({
      where: { tenantId: pkg.tenantId, albumId: pkg.albumId, packageItems: { some: { packageId: pkg.id } }, asset: { status: 'ACTIVE' } },
      orderBy: ALBUM_PHOTO_ORDER,
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  /**
   * Único caminho por onde pacotes nascem e crescem: ao publicar e, depois, pela rotina, que cobre
   * conferência, marcação à mão e cadastro novo. Também tira o oferecido que ficou sem foto. Repetir
   * não tem efeito.
   */
  async syncAlbum(tenantId: string, albumId: string): Promise<{ created: number; itemsAdded: number }> {
    const out = await this.prisma.$transaction(async (tx) => {
      const album = await lockAlbum(tx, tenantId, albumId);
      if (album.status !== 'PUBLISHED') return null;
      const photosOf = await this.photosByMember(tx, tenantId, albumId);
      const packages = await tx.mediaPhotoPackage.findMany({
        where: { tenantId, albumId },
        include: { items: { select: { albumPhotoId: true } } },
      });
      const known = new Set(packages.map((p) => p.memberId));
      const fresh = [...photosOf.keys()].filter((memberId) => !known.has(memberId));
      // Expirado com o álbum no ar: tinha ficado sem fotos e voltou a ter.
      const back = packages.filter((p) => p.status === 'EXPIRED' && photosOf.has(p.memberId)).map((p) => p.id);
      await tx.mediaPhotoPackage.updateMany({ where: { id: { in: back } }, data: { status: 'OFFERED' } });
      const rows = await tx.mediaPhotoPackage.createManyAndReturn({
        data: fresh.map((memberId) => ({ tenantId, albumId, memberId })),
        select: { id: true },
      });
      const offered = [...rows.map((r) => r.id), ...back];
      if (!album.freeRelease) {
        await this.notices.enqueueSpaced(tenantId, offered.map((packageId) => ({ kind: 'OFFER', packageId })), tx);
      }
      const emptied = packages.filter((p) => p.status === 'OFFERED' && !photosOf.has(p.memberId)).map((p) => p.memberId);
      let itemsAdded = 0;
      const now = new Date();
      for (const pkg of packages) {
        if (pkg.status !== 'RELEASED' || !pkg.downloadUntil || pkg.downloadUntil <= now) continue;
        const has = new Set(pkg.items.map((i) => i.albumPhotoId));
        const missing = (photosOf.get(pkg.memberId) ?? []).filter((id) => !has.has(id));
        if (missing.length === 0) continue;
        await tx.mediaPhotoPackageItem.createMany({ data: missing.map((albumPhotoId) => ({ tenantId, packageId: pkg.id, albumPhotoId })) });
        await this.discardZip(tx, [pkg.id]);
        itemsAdded += missing.length;
      }
      return { created: offered.length, itemsAdded, emptied, free: album.freeRelease };
    }, ALBUM_TX);
    if (!out) return { created: 0, itemsAdded: 0 };
    for (const memberId of out.emptied) await this.pruneEmptyForMember(tenantId, memberId);
    if (out.free) await this.releaseFree(tenantId, albumId, null);
    return { created: out.created, itemsAdded: out.itemsAdded };
  }

  /** Rotina: todos os álbuns no ar. O erro de um não impede os outros. */
  async syncPublished(onError: (albumId: string, err: Error) => void): Promise<void> {
    const albums = await this.prisma.mediaAlbum.findMany({ where: { status: 'PUBLISHED' }, select: { id: true, tenantId: true } });
    for (const { id, tenantId } of albums) await this.syncAlbum(tenantId, id).catch((err: Error) => onError(id, err));
  }

  /** Álbum sem custo: libera tudo o que ainda está só oferecido, uma transação por pacote. */
  async releaseFree(tenantId: string, albumId: string, actor: AuditActor | null): Promise<number> {
    const rows = await this.prisma.mediaPhotoPackage.findMany({ where: { tenantId, albumId, status: 'OFFERED' }, select: { id: true } });
    let released = 0;
    for (const { id } of rows) {
      const out = await this.prisma.$transaction(async (tx) => {
        const album = await lockAlbum(tx, tenantId, albumId);
        if (album.status !== 'PUBLISHED' || !album.freeRelease) return null;
        return this.release(tx, id, { reason: 'FREE_ALBUM', actor });
      }, ALBUM_TX);
      if (out?.released) released += 1;
    }
    return released;
  }

  /**
   * Libera dentro da transação de quem chama. A troca é condicionada: pacote já liberado não muda.
   * Itens, prazo, cancelamento dos outros pedidos, aviso e auditoria entram juntos ou não entram.
   */
  async release(tx: Tx, packageId: string, input: ReleaseInput): Promise<{ released: boolean; items: number }> {
    const { albumId } = await tx.mediaPhotoPackage.findUniqueOrThrow({ where: { id: packageId }, select: { albumId: true } });
    await lockAlbumRow(tx, albumId);
    const releasedAt = new Date();
    const { count } = await tx.mediaPhotoPackage.updateMany({
      where: { id: packageId, status: { not: 'RELEASED' } },
      data: {
        status: 'RELEASED',
        releaseReason: input.reason,
        releasedAt,
        releasedById: input.by?.id ?? null,
        releasedByName: input.by?.name ?? null,
        releaseNote: input.note ?? null,
        downloadUntil: addMonths(releasedAt, PHOTO_DOWNLOAD_MONTHS),
      },
    });
    if (count === 0) return { released: false, items: 0 };
    const pkg = await tx.mediaPhotoPackage.findUniqueOrThrow({ where: { id: packageId } });
    const { tenantId, memberId } = pkg;
    const photos = await this.offeredPhotoIds(tenantId, albumId, memberId, tx);
    await tx.mediaPhotoPackageItem.createMany({
      data: photos.map((albumPhotoId) => ({ tenantId, packageId, albumPhotoId })),
      skipDuplicates: true,
    });
    await this.closePendingOrders(tx, tenantId, [packageId], 'CANCELED', input.keepOrderId);
    if (photos.length > 0) await this.notices.enqueue(tenantId, { kind: 'RELEASED', packageId }, tx);
    await this.audit.record(
      {
        tenantId,
        actor: input.actor ?? input.by ?? null,
        module: 'media',
        entityType: 'MediaPhotoPackage',
        entityId: packageId,
        action: 'RELEASE',
        meta: { reason: input.reason, albumId, memberId, photos: photos.length, ...(input.note ? { note: input.note } : {}) },
      },
      tx,
    );
    return { released: true, items: photos.length };
  }

  /** Encerra os pedidos pendentes e deixa na fila o apagamento das cobranças: PIX cancelado não pode continuar pagável. */
  async closePendingOrders(
    tx: Tx,
    tenantId: string,
    packageIds: string[],
    status: Extract<MediaPhotoOrderStatus, 'CANCELED' | 'EXPIRED'>,
    exceptOrderId?: string,
  ): Promise<number> {
    const orders = await tx.mediaPhotoOrder.findMany({
      where: { tenantId, packageId: { in: packageIds }, status: 'PENDING', ...(exceptOrderId ? { id: { not: exceptOrderId } } : {}) },
      select: { id: true },
    });
    let closed = 0;
    for (const { id } of orders) if (await this.closeOrder(tx, id, status)) closed += 1;
    return closed;
  }

  /** O álbum encerrou: o que estava só oferecido acaba, e o PIX pendente deixa de ser pagável. */
  async expireOffered(tx: Tx, tenantId: string, albumId: string): Promise<void> {
    const rows = await tx.mediaPhotoPackage.findMany({ where: { tenantId, albumId, status: 'OFFERED' }, select: { id: true } });
    if (rows.length === 0) return;
    const packageIds = rows.map((r) => r.id);
    // Pago e ainda não liberado: encerrar agora apagaria as fotos. A rotina de reparo libera em minutos.
    const waiting = await tx.mediaPhotoOrder.findMany({
      where: { packageId: { in: packageIds }, status: { not: 'CONFIRMED' }, transactionId: { not: null } },
      select: { transactionId: true },
    });
    const paid = await tx.financialTransaction.count({ where: { tenantId, id: { in: waiting.map((o) => o.transactionId!) }, status: 'CONFIRMED' } });
    if (paid > 0) throw new ConflictException('Há um pagamento confirmado ainda sendo liberado. Tente de novo em alguns minutos.');
    await this.closePendingOrders(tx, tenantId, packageIds, 'CANCELED');
    await tx.mediaPhotoPackage.updateMany({ where: { id: { in: packageIds } }, data: { status: 'EXPIRED' } });
  }

  /** `chargeDeleted`: quem chama já apagou a cobrança no Asaas. */
  async closeOrder(
    tx: Tx,
    orderId: string,
    status: 'CANCELED' | 'EXPIRED',
    opts: { actor?: AuditActor; chargeDeleted?: boolean } = {},
  ): Promise<boolean> {
    const { count } = await tx.mediaPhotoOrder.updateMany({
      where: { id: orderId, status: 'PENDING' },
      data: { status, ...(status === 'CANCELED' ? { canceledAt: new Date() } : {}) },
    });
    if (count === 0) return false;
    const { tenantId, asaasPaymentId } = await tx.mediaPhotoOrder.findUniqueOrThrow({ where: { id: orderId } });
    if (asaasPaymentId && !opts.chargeDeleted) await this.enqueueCancelCharge(tx, tenantId, asaasPaymentId);
    await this.audit.record(
      { tenantId, actor: opts.actor ?? null, module: 'media', entityType: 'MediaPhotoOrder', entityId: orderId, action: status === 'CANCELED' ? 'CANCEL' : 'EXPIRE' },
      tx,
    );
    return true;
  }

  async enqueueCancelCharge(tx: Tx, tenantId: string, asaasPaymentId: string): Promise<void> {
    await this.jobs.enqueue({ tenantId, type: JOB_CANCEL_PHOTO_CHARGE, payload: { asaasPaymentId } }, tx);
  }

  /** Job: apaga a cobrança no Asaas, se nenhum pedido dela foi pago ou voltou a esperar. */
  async cancelCharge(tenantId: string, asaasPaymentId: string): Promise<void> {
    const live = await this.prisma.mediaPhotoOrder.count({
      where: { tenantId, asaasPaymentId, status: { in: ['PENDING', 'CONFIRMED'] } },
    });
    if (live > 0) return;
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { asaasApiKey: true } });
    if (!tenant?.asaasApiKey) return;
    await this.asaas.deletePayment({ apiKey: this.credentials.getDecryptedApiKey(tenant.asaasApiKey), paymentId: asaasPaymentId });
  }

  /** O arquivo único não corresponde mais ao pacote. O objeto sai pela fila, que tenta de novo se o storage falhar. */
  async discardZip(tx: Tx, packageIds: string[]): Promise<void> {
    const rows = await tx.mediaPhotoPackage.findMany({
      where: { id: { in: packageIds }, zipKey: { not: null } },
      select: { id: true, tenantId: true, zipKey: true },
    });
    if (rows.length === 0) return;
    await tx.mediaPhotoPackage.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { zipKey: null, zipBuiltAt: null } });
    await this.jobs.enqueueMany(rows.map((r) => ({ tenantId: r.tenantId, type: JOB_DROP_PHOTO_ZIP, payload: { key: r.zipKey } })), tx);
  }

  async discardZipForPhotos(tx: Tx, tenantId: string, albumPhotoIds: string[]): Promise<void> {
    const items = await tx.mediaPhotoPackageItem.findMany({
      where: { tenantId, albumPhotoId: { in: albumPhotoIds } },
      select: { packageId: true },
      distinct: ['packageId'],
    });
    await this.discardZip(tx, items.map((i) => i.packageId));
  }

  /** Job: apaga o arquivo único que nenhum pacote usa mais. */
  async dropZip(tenantId: string, key: string): Promise<void> {
    if (!key.startsWith(`tenants/${tenantId}/`)) return;
    if ((await this.prisma.mediaPhotoPackage.count({ where: { zipKey: key } })) > 0) return;
    await this.storage.deletePrivateObject(key);
  }

  /** Apagar um arquivo único que desistiu volta à fila até conseguir. */
  async resumeZipDrops(): Promise<void> {
    await this.prisma.mediaJob.updateMany({
      where: { type: JOB_DROP_PHOTO_ZIP, status: 'FAILED' },
      data: { status: 'QUEUED', attempts: 0, runAfter: new Date(), finishedAt: null },
    });
  }

  /**
   * Quando a pessoa perde ligações. Pacote oferecido sem foto some; se já teve pedido, fica
   * como expirado, para um pagamento atrasado ainda achar o pedido. Pacote liberado não é tocado.
   */
  async pruneEmptyForMember(tenantId: string, memberId: string): Promise<{ removed: number }> {
    const rows = await this.prisma.mediaPhotoPackage.findMany({ where: { tenantId, memberId, status: 'OFFERED' }, select: { id: true, albumId: true } });
    let removed = 0;
    for (const { id, albumId } of rows) {
      const gone = await this.prisma.$transaction(async (tx) => {
        await lockAlbumRow(tx, albumId);
        const pkg = await tx.mediaPhotoPackage.findFirst({ where: { id, status: 'OFFERED' }, include: { _count: { select: { orders: true } } } });
        if (!pkg || (await this.offeredPhotoIds(tenantId, albumId, memberId, tx)).length > 0) return false;
        if (pkg._count.orders === 0) {
          await tx.mediaPhotoPackage.delete({ where: { id } });
          return true;
        }
        await this.closePendingOrders(tx, tenantId, [id], 'CANCELED');
        await tx.mediaPhotoPackage.update({ where: { id }, data: { status: 'EXPIRED' } });
        return true;
      }, ALBUM_TX);
      if (gone) removed += 1;
    }
    return { removed };
  }

  /** Pessoa ativa e que não é menor de 18 pela ficha → fotos dela na oferta. */
  async photosByMember(db: Tx, tenantId: string, albumId: string): Promise<Map<string, string[]>> {
    const rows = await db.mediaPersonMatch.findMany({
      where: {
        tenantId,
        albumId,
        status: 'CONFIRMED',
        albumPhoto: photoViewWhere(albumId, 'offered'),
        member: { tenantId, archivedAt: null, status: { not: 'DECEASED' } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { memberId: true, albumPhotoId: true, member: { select: { birthDate: true } } },
    });
    const out = new Map<string, string[]>();
    for (const r of rows) {
      if (r.member.birthDate && !isAdult(r.member.birthDate)) continue;
      out.set(r.memberId, [...(out.get(r.memberId) ?? []), r.albumPhotoId]);
    }
    return out;
  }
}
