import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { FinancialPayerProfile, MediaPhotoOrder, MediaPhotoOrderStatus, Prisma } from '@prisma/client';
import { toBuffer } from 'qrcode';
import { isValidCpfDigits, normalizeCpf } from '../../../../common/cpf';
import { PrismaService } from '../../../../prisma/prisma.service';
import { AuditService } from '../../../audit/audit.service';
import { AsaasClient } from '../../../financial/asaas/asaas.client';
import { PayerProfilesService } from '../../../financial/payer-profiles.service';
import { SITE_ACTOR } from '../../../members/members.shared';
import type { ReadySiteIdentity } from '../../../members/site/site-identity';
import { assertSelfService, isUniqueError, selfServiceOf } from '../../../members/site/site-rules';
import { TenantCredentialsService } from '../../../tenants/tenant-credentials.service';
import { lockAlbumRow } from '../album-lock';
import { ALBUM_TX } from '../photos.constants';
import type { CreatePhotoOrderDto } from '../site/dto/site-photos.dto';
import { buildMediaPhotoExternalReference } from './media-photo-external-reference';
import { MediaPhotoNoticesService } from './media-photo-notices.service';
import { MediaPhotoPackagesService } from './media-photo-packages.service';
import { PHOTO_ORDER_TTL_HOURS, PHOTO_TX_TYPE, isValidOfferAmount } from './photo-offer.constants';

type Tx = Prisma.TransactionClient;
export type PhotoOrderView = {
  orderId: string;
  status: MediaPhotoOrderStatus;
  amountCents: number;
  pix: { encodedImage: string; payload: string; expirationDate: string | null } | null;
  invoiceUrl: string | null;
};

const orderDeadline = (now = new Date()) => new Date(now.getTime() - PHOTO_ORDER_TTL_HOURS * 3_600_000);
const unavailable = () =>
  new ServiceUnavailableException({ code: 'PAYMENT_UNAVAILABLE', message: 'Não conseguimos gerar o PIX agora. Tente de novo em alguns minutos.' });
const incomplete = () =>
  new ConflictException({ code: 'ORDER_INCOMPLETE', message: 'Este pedido não foi concluído. Gere o PIX de novo.' });
const released = () => new ConflictException({ code: 'PACKAGE_RELEASED', message: 'Suas fotos já estão liberadas.' });

/** O Asaas manda a data sem fuso, no horário de Brasília. */
function parsePixExpiry(value: string | undefined): Date | null {
  if (!value) return null;
  const d = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value.trim().replace(' ', 'T')}-03:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Contribuição de valor livre por um pacote de fotos, por PIX. */
@Injectable()
export class MediaPhotoOrdersService {
  private readonly logger = new Logger(MediaPhotoOrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly packages: MediaPhotoPackagesService,
    private readonly notices: MediaPhotoNoticesService,
    private readonly audit: AuditService,
    private readonly asaas: AsaasClient,
    private readonly credentials: TenantCredentialsService,
    private readonly payers: PayerProfilesService,
  ) {}

  async create(who: ReadySiteIdentity, albumId: string, dto: CreatePhotoOrderDto): Promise<PhotoOrderView> {
    const { tenant, member } = who;
    if (selfServiceOf(member.birthDate) === 'MINOR') assertSelfService(member);
    const pkg = await this.prisma.mediaPhotoPackage.findFirst({
      where: { tenantId: tenant.id, albumId, memberId: member.id },
      include: { album: { select: { title: true, status: true } } },
    });
    if (!pkg) throw new NotFoundException('Fotos não encontradas.');
    this.assertOffered(pkg.status, pkg.album.status);
    if ((await this.packages.photoIds(pkg)).length === 0) throw new NotFoundException('Fotos não encontradas.');
    if (!isValidOfferAmount(dto.amountCents)) {
      throw new UnprocessableEntityException({ code: 'AMOUNT_OUT_OF_RANGE', message: 'Escolha um valor entre R$ 5 e R$ 150, sem centavos.' });
    }
    if (!tenant.asaasApiKey) throw unavailable();
    const cpf = this.cpfFor(member.cpf, dto.cpf);
    const apiKey = this.credentials.getDecryptedApiKey(tenant.asaasApiKey);

    const placed = await this.place(tenant.id, albumId, pkg.id, dto, apiKey);
    if (!placed.fresh) return this.view(placed.order);

    const { order } = placed;
    let paymentId: string | null = null;
    try {
      const payer = await this.payerFor(who, cpf);
      const customerId = payer.asaasCustomerId ?? (await this.newCustomer(apiKey, payer));
      const payment = await this.asaas.createPayment({
        apiKey,
        customerId,
        billingType: 'PIX',
        value: dto.amountCents / 100,
        dueDate: new Date().toISOString().slice(0, 10),
        description: `Fotos · ${pkg.album.title}`,
        externalReference: buildMediaPhotoExternalReference(tenant.slug, order.id),
      });
      paymentId = payment.id;
      const pix = payment.pixTransaction?.payload ? payment.pixTransaction : await this.asaas.getPixQrCode({ apiKey, paymentId });
      if (!pix.payload) throw new Error('cobrança sem código PIX');
      const saved = await this.saveCharge(order, albumId, {
        payerProfileId: payer.id,
        asaasPaymentId: payment.id,
        pixPayload: pix.payload,
        pixExpiresAt: parsePixExpiry(pix.expirationDate),
        invoiceUrl: payment.invoiceUrl ?? null,
      }, payment.billingType);
      if (saved) return this.view(saved);
    } catch (err) {
      this.logger.error(`Pedido ${order.id}: cobrança não criada: ${(err as Error).message}`);
      await this.undo(order.id, apiKey, paymentId);
      throw unavailable();
    }
    // O pedido foi encerrado enquanto a cobrança era criada: cortesia, álbum fechado ou outro pedido.
    await this.undo(order.id, apiKey, paymentId);
    const now = await this.prisma.mediaPhotoPackage.findUnique({ where: { id: pkg.id }, select: { status: true, album: { select: { status: true } } } });
    if (now) this.assertOffered(now.status, now.album.status);
    throw incomplete();
  }

  private assertOffered(pkgStatus: string, albumStatus: string): void {
    if (pkgStatus === 'RELEASED') throw released();
    if (albumStatus !== 'PUBLISHED' || pkgStatus !== 'OFFERED') {
      throw new ConflictException({ code: 'ALBUM_NOT_PUBLISHED', message: 'Estas fotos não estão mais disponíveis.' });
    }
  }

  /** O CPF da ficha vale sempre; o digitado só serve a quem não tem CPF na ficha. */
  private cpfFor(ofMember: string | null, typed: string | undefined): { value: string; proven: boolean } {
    const raw = ofMember || typed;
    if (!raw?.trim()) throw new UnprocessableEntityException({ code: 'CPF_REQUIRED', message: 'Informe o CPF de quem vai pagar.' });
    const digits = raw.replace(/\D/g, '');
    if (!isValidCpfDigits(digits)) throw new UnprocessableEntityException({ code: 'CPF_INVALID', message: 'CPF inválido.' });
    return { value: normalizeCpf(digits), proven: !!ofMember };
  }

  /** Devolve o pedido que já serve ou grava um novo. Cobrança anterior de outro valor é apagada antes. */
  private async place(
    tenantId: string,
    albumId: string,
    packageId: string,
    dto: CreatePhotoOrderDto,
    apiKey: string,
  ): Promise<{ order: MediaPhotoOrder; fresh: boolean }> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const out = await this.prisma.$transaction((tx) => this.tryPlace(tx, tenantId, albumId, packageId, dto), ALBUM_TX).catch((err: unknown) => {
        if (isUniqueError(err)) return null;
        throw err;
      });
      if (!out) continue;
      if ('order' in out) return out;
      for (const { id, asaasPaymentId } of out.replace) {
        // Asaas recusou apagar (fora do ar, ou acabou de ser paga): o pedido anterior continua valendo.
        await this.asaas.deletePayment({ apiKey, paymentId: asaasPaymentId! }).catch((err: Error) => {
          this.logger.warn(`Pedido ${id}: a cobrança anterior não foi apagada: ${err.message}`);
          throw unavailable();
        });
        await this.prisma.$transaction(async (tx) => {
          await lockAlbumRow(tx, albumId);
          await this.packages.closeOrder(tx, id, 'CANCELED', { actor: SITE_ACTOR, chargeDeleted: true });
        }, ALBUM_TX);
      }
    }
    throw incomplete();
  }

  private async tryPlace(
    tx: Tx,
    tenantId: string,
    albumId: string,
    packageId: string,
    dto: CreatePhotoOrderDto,
  ): Promise<{ order: MediaPhotoOrder; fresh: boolean } | { replace: MediaPhotoOrder[] }> {
    await lockAlbumRow(tx, albumId);
    const pkg = await tx.mediaPhotoPackage.findUniqueOrThrow({ where: { id: packageId }, select: { status: true, album: { select: { status: true } } } });
    this.assertOffered(pkg.status, pkg.album.status);
    const { idempotencyKey, amountCents } = dto;
    const same = await tx.mediaPhotoOrder.findUnique({ where: { tenantId_idempotencyKey: { tenantId, idempotencyKey } } });
    if (same && (same.packageId !== packageId || same.amountCents !== amountCents)) {
      throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED', message: 'Esta tentativa já foi usada em outro álbum ou com outro valor.' });
    }
    if (same && !same.asaasPaymentId) throw incomplete();
    if (same) return { order: same, fresh: false };

    const pending = await tx.mediaPhotoOrder.findMany({ where: { packageId, status: 'PENDING' }, orderBy: { createdAt: 'desc' } });
    const usable = pending.find((o) => o.asaasPaymentId && o.amountCents === amountCents && o.createdAt > orderDeadline() && !(o.pixExpiresAt && o.pixExpiresAt <= new Date()));
    if (usable) return { order: usable, fresh: false };
    const replace = pending.filter((o) => o.asaasPaymentId);
    if (replace.length > 0) return { replace };
    // Sem cobrança: ficou pela metade, ou outra aba está criando agora. Esta tentativa vence.
    for (const o of pending) await this.packages.closeOrder(tx, o.id, 'CANCELED', { actor: SITE_ACTOR });
    const order = await tx.mediaPhotoOrder.create({ data: { tenantId, packageId, amountCents, idempotencyKey } });
    return { order, fresh: true };
  }

  /**
   * O pagador que já existe é usado como está. Só o CPF da ficha liga o pagador à pessoa: o digitado
   * não prova de quem é, e a ligação faria pagamentos do dono do CPF aparecerem para quem o digitou.
   */
  private async payerFor(who: ReadySiteIdentity, cpf: { value: string; proven: boolean }): Promise<FinancialPayerProfile> {
    const { tenant, member } = who;
    const payer =
      (await this.prisma.financialPayerProfile.findUnique({ where: { tenantId_cpf: { tenantId: tenant.id, cpf: cpf.value } } })) ??
      (await this.payers.upsertForTenant(tenant.id, { cpf: cpf.value, name: member.fullName, email: member.email || who.email }));
    if (cpf.proven && !payer.memberId) {
      await this.prisma.financialPayerProfile.updateMany({ where: { id: payer.id, memberId: null }, data: { memberId: member.id } });
    }
    return payer;
  }

  private async newCustomer(apiKey: string, payer: FinancialPayerProfile): Promise<string> {
    const customer = await this.asaas.createCustomer({
      apiKey,
      name: payer.name,
      email: payer.email,
      phone: payer.phone ?? undefined,
      cpfCnpj: payer.cpf,
    });
    await this.prisma.financialPayerProfile.update({ where: { id: payer.id }, data: { asaasCustomerId: customer.id } });
    return customer.id;
  }

  /** `null` quando o pedido deixou de esperar pagamento nesse meio tempo. */
  private saveCharge(
    order: MediaPhotoOrder,
    albumId: string,
    charge: Pick<MediaPhotoOrder, 'payerProfileId' | 'pixPayload' | 'pixExpiresAt' | 'invoiceUrl'> & { asaasPaymentId: string },
    billingType: string,
  ): Promise<MediaPhotoOrder | null> {
    const { id: orderId, tenantId, packageId, amountCents } = order;
    return this.prisma.$transaction(async (tx) => {
      await lockAlbumRow(tx, albumId);
      const { count } = await tx.mediaPhotoOrder.updateMany({ where: { id: orderId, status: 'PENDING' }, data: charge });
      if (count === 0) return null;
      const { id: transactionId } = await tx.financialTransaction.create({
        data: {
          tenantId,
          payerProfileId: charge.payerProfileId,
          asaasPaymentId: charge.asaasPaymentId,
          type: PHOTO_TX_TYPE,
          amountCents,
          status: 'PENDING',
          billingType,
          rawPayloadRef: { albumId, packageId, orderId },
        },
      });
      const saved = await tx.mediaPhotoOrder.update({ where: { id: orderId }, data: { transactionId } });
      await this.record(tx, saved, 'CREATE', { amountCents, packageId });
      return saved;
    }, ALBUM_TX);
  }

  /** Nenhuma cobrança fica pagável sem pedido: o que o Asaas não apagar agora vai para a fila. */
  private async undo(orderId: string, apiKey: string, paymentId: string | null): Promise<void> {
    const chargeDeleted = paymentId
      ? await this.asaas.deletePayment({ apiKey, paymentId }).then(() => true, () => false)
      : true;
    try {
      await this.prisma.$transaction(async (tx) => {
        // O id da cobrança fica no pedido mesmo cancelado: se ela ainda for paga, o pagamento acha o pedido.
        if (paymentId) await tx.mediaPhotoOrder.update({ where: { id: orderId }, data: { asaasPaymentId: paymentId } });
        const closed = await this.packages.closeOrder(tx, orderId, 'CANCELED', { chargeDeleted });
        if (!closed && paymentId && !chargeDeleted) {
          const { tenantId } = await tx.mediaPhotoOrder.findUniqueOrThrow({ where: { id: orderId }, select: { tenantId: true } });
          await this.packages.enqueueCancelCharge(tx, tenantId, paymentId);
        }
      });
    } catch (err) {
      this.logger.error(`Pedido ${orderId} (cobrança ${paymentId ?? 'nenhuma'}) não foi desfeito: ${(err as Error).message}`);
    }
  }

  async getStatus(who: ReadySiteIdentity, orderId: string): Promise<{ status: MediaPhotoOrderStatus; confirmedAt: string | null }> {
    const order = await this.prisma.mediaPhotoOrder.findFirst({
      where: { id: orderId, tenantId: who.tenant.id, package: { memberId: who.member.id } },
      select: { status: true, confirmedAt: true },
    });
    if (!order) throw new NotFoundException('Pedido não encontrado.');
    return { status: order.status, confirmedAt: order.confirmedAt?.toISOString() ?? null };
  }

  /** O PIX que ainda espera pagamento, para mostrar de novo quando a pessoa volta. */
  async pendingView(packageId: string): Promise<PhotoOrderView | null> {
    const order = await this.prisma.mediaPhotoOrder.findFirst({
      where: { packageId, status: 'PENDING', asaasPaymentId: { not: null }, createdAt: { gt: orderDeadline() }, OR: [{ pixExpiresAt: null }, { pixExpiresAt: { gt: new Date() } }] },
      orderBy: { createdAt: 'desc' },
    });
    return order ? this.view(order) : null;
  }

  private async view(o: MediaPhotoOrder): Promise<PhotoOrderView> {
    const waiting = o.status === 'PENDING' && o.pixPayload;
    return {
      orderId: o.id,
      status: o.status,
      amountCents: o.amountCents,
      pix: waiting
        ? {
            encodedImage: (await toBuffer(o.pixPayload!, { type: 'png', errorCorrectionLevel: 'M', margin: 2, width: 320 })).toString('base64'),
            payload: o.pixPayload!,
            expirationDate: o.pixExpiresAt?.toISOString() ?? null,
          }
        : null,
      invoiceUrl: waiting ? o.invoiceUrl : null,
    };
  }

  /**
   * Chamado pelo webhook depois de confirmar a transação, e pela rotina de reparo. Repetir não faz
   * nada. Nunca lança: a mídia não pode fazer o webhook responder erro.
   */
  async afterPaymentConfirmed(tenantId: string, asaasPaymentId: string): Promise<boolean> {
    try {
      const orders = await this.prisma.mediaPhotoOrder.findMany({
        where: { tenantId, asaasPaymentId, status: { not: 'CONFIRMED' } },
        select: { id: true, packageId: true, package: { select: { albumId: true } } },
      });
      let done = false;
      for (const o of orders) done = (await this.confirm(tenantId, asaasPaymentId, o.id, o.packageId, o.package.albumId)) || done;
      return done;
    } catch (err) {
      this.logger.error(`Pagamento ${asaasPaymentId}: a liberação das fotos falhou e fica para a rotina: ${(err as Error).message}`);
      return false;
    }
  }

  private confirm(tenantId: string, asaasPaymentId: string, orderId: string, packageId: string, albumId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await lockAlbumRow(tx, albumId);
      // Lido com a trava: um estorno já aplicado não libera.
      const paid = await tx.financialTransaction.count({ where: { tenantId, asaasPaymentId, type: PHOTO_TX_TYPE, status: 'CONFIRMED' } });
      if (paid === 0) return false;
      const { count } = await tx.mediaPhotoOrder.updateMany({
        where: { id: orderId, status: { not: 'CONFIRMED' } },
        data: { status: 'CONFIRMED', confirmedAt: new Date(), canceledAt: null },
      });
      if (count === 0) return false;
      const out = await this.packages.release(tx, packageId, { reason: 'PAID', keepOrderId: orderId });
      if (!out.released) await tx.mediaPhotoOrder.update({ where: { id: orderId }, data: { duplicate: true } });
      const why = !out.released ? 'DUPLICATE' : out.items === 0 ? 'NO_PHOTOS' : null;
      if (why) await this.notices.enqueue(tenantId, { kind: 'PAYMENT_TO_REFUND', orderId, why }, tx);
      await this.record(tx, { id: orderId, tenantId }, 'CONFIRM', { packageId, asaasPaymentId, ...(why ? { toRefund: why } : {}) });
      return true;
    }, ALBUM_TX);
  }

  /** Rotina: libera o que foi pago e ficou para trás, e só depois expira o que ninguém pagou. */
  async expireAndRepair(now = new Date()): Promise<{ expired: number; repaired: number }> {
    const paid = await this.prisma.$queryRaw<{ tenantId: string; asaasPaymentId: string }[]>`
      SELECT o.tenant_id AS "tenantId", o.asaas_payment_id AS "asaasPaymentId"
      FROM media_photo_orders o
      JOIN financial_transactions t ON t.id = o.transaction_id
      WHERE o.status <> 'CONFIRMED' AND t.status = 'CONFIRMED' AND o.asaas_payment_id IS NOT NULL`;
    let repaired = 0;
    for (const { tenantId, asaasPaymentId } of paid) {
      if (await this.afterPaymentConfirmed(tenantId, asaasPaymentId)) repaired += 1;
    }
    const late = await this.prisma.mediaPhotoOrder.findMany({
      where: { status: 'PENDING', createdAt: { lt: orderDeadline(now) } },
      select: { id: true, asaasPaymentId: true, tenantId: true, package: { select: { albumId: true } } },
    });
    let expired = 0;
    for (const o of late) {
      const closed = await this.prisma.$transaction(async (tx) => {
        await lockAlbumRow(tx, o.package.albumId);
        const paidNow = o.asaasPaymentId
          ? await tx.financialTransaction.count({ where: { tenantId: o.tenantId, asaasPaymentId: o.asaasPaymentId, status: 'CONFIRMED' } })
          : 0;
        return paidNow === 0 && this.packages.closeOrder(tx, o.id, 'EXPIRED');
      }, ALBUM_TX);
      if (closed) expired += 1;
    }
    return { expired, repaired };
  }

  private record(tx: Tx, order: { id: string; tenantId: string }, action: string, meta: Record<string, unknown>): Promise<void> {
    return this.audit.record(
      {
        tenantId: order.tenantId,
        actor: action === 'CREATE' ? SITE_ACTOR : null,
        module: 'media',
        entityType: 'MediaPhotoOrder',
        entityId: order.id,
        action,
        meta,
      },
      tx,
    );
  }
}
