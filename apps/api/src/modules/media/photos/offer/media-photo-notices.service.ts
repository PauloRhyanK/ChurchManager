import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MediaJob, Prisma } from '@prisma/client';
import { PrismaService } from '../../../../prisma/prisma.service';
import { Mailer } from '../../../mail/mailer';
import { TenantPublicWebOriginService } from '../../../tenants/tenant-public-web-origin.service';
import { panelUrl } from '../../upload-links/panel-url';
import { MediaJobsService } from '../../worker/media-jobs.service';
import { PhotoSettingsService } from '../photo-settings.service';
import { buildPhotoNoticeEmail, type PhotoNoticeEmailInput } from './photo-notices.email';
import { JOB_PHOTO_NOTICE } from './photo-offer.constants';

/** Um tipo de job para todos os avisos da oferta; `kind` diz qual. */
export type PhotoNotice =
  | { kind: 'OFFER' | 'RELEASED' | 'LAST_DAYS'; packageId: string }
  | { kind: 'ENROLLMENT_REJECTED'; memberId: string; reason: string }
  /** `offered` nulo: o álbum não foi publicado. */
  | { kind: 'LAST_DAYS_TEAM'; albumId: string; offered: number | null }
  | { kind: 'ENROLLMENTS_PENDING'; count: number }
  | { kind: 'REMOVAL_REQUEST'; albumId: string; memberName: string }
  | { kind: 'PAYMENT_TO_REFUND'; orderId: string; why: 'DUPLICATE' | 'NO_PHOTOS' };

const DEFAULT_SITE_PATH = '/membros/fotos';
const REFUND_REASON = {
  DUPLICATE: 'as fotos já estavam liberadas por outro pagamento.',
  NO_PHOTOS: 'não há mais fotos para entregar.',
} as const;
const dateLabel = (d: Date | null) => d?.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const money = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const firstNameOf = (m: { fullName: string; socialName: string | null }) => (m.socialName || m.fullName).trim().split(/\s+/)[0];

const MEMBER = { id: true, fullName: true, socialName: true, email: true, archivedAt: true, status: true } as const;
type NoticeMember = Prisma.MemberGetPayload<{ select: typeof MEMBER }>;

/** Avisos por e-mail da oferta das fotos. Saem pelo worker: lançar no `handle` faz o job tentar de novo. */
@Injectable()
export class MediaPhotoNoticesService {
  private readonly logger = new Logger(MediaPhotoNoticesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: MediaJobsService,
    private readonly settings: PhotoSettingsService,
    private readonly origins: TenantPublicWebOriginService,
    private readonly config: ConfigService,
    private readonly mailer: Mailer,
  ) {}

  async enqueue(tenantId: string, notice: PhotoNotice, tx?: Prisma.TransactionClient): Promise<void> {
    await this.jobs.enqueue({ tenantId, type: JOB_PHOTO_NOTICE, payload: notice }, tx);
  }

  /** Um por segundo, para não despejar centenas de e-mails de uma vez no provedor. */
  async enqueueSpaced(tenantId: string, notices: PhotoNotice[], tx?: Prisma.TransactionClient): Promise<void> {
    const start = Date.now();
    await this.jobs.enqueueMany(
      notices.map((payload, i) => ({ tenantId, type: JOB_PHOTO_NOTICE, payload, runAfter: new Date(start + i * 1000) })),
      tx,
    );
  }

  /** Quem deu "Encontrar minhas fotos", ou aceita comunicação da igreja. */
  async canNotify(tenantId: string, memberId: string): Promise<boolean> {
    return (await this.notifiable(tenantId, [memberId])).has(memberId);
  }

  async notifiable(tenantId: string, memberIds: string[]): Promise<Set<string>> {
    const rows = await this.prisma.memberConsent.findMany({
      where: { tenantId, memberId: { in: memberIds }, purpose: { in: ['PHOTO_SEARCH', 'COMMUNICATION'] }, revokedAt: null },
      select: { memberId: true },
    });
    return new Set(rows.map((r) => r.memberId));
  }

  /** Página das fotos no site da igreja; `null` sem origem pública cadastrada. */
  async albumLink(tenantId: string, albumId?: string): Promise<string | null> {
    const [first] = await this.origins.listForTenant(tenantId);
    if (!first) return null;
    const path = `/${(this.config.get<string>('MEDIA_PHOTOS_SITE_PATH') || DEFAULT_SITE_PATH).replace(/^\/+|\/+$/g, '')}`;
    return `${first.origin}${path}${albumId ? `/${albumId}` : ''}`;
  }

  async handle(job: MediaJob): Promise<void> {
    const { tenantId } = job;
    const notice = job.payload as unknown as PhotoNotice;
    switch (notice.kind) {
      case 'OFFER':
      case 'RELEASED':
      case 'LAST_DAYS':
        return this.packageNotice(tenantId, notice.kind, notice.packageId);
      case 'ENROLLMENT_REJECTED': {
        const member = await this.prisma.member.findFirst({ where: { id: notice.memberId, tenantId }, select: MEMBER });
        if (!member || !(await this.canNotify(tenantId, member.id))) return;
        await this.toMember(tenantId, member, { kind: notice.kind, reason: notice.reason });
        return;
      }
      case 'LAST_DAYS_TEAM': {
        const album = await this.album(tenantId, notice.albumId);
        if (!album) return;
        return this.toTeam(tenantId, `/midia/fotos/${album.id}`, {
          kind: notice.kind,
          albumTitle: album.title,
          count: notice.offered ?? undefined,
          untilLabel: dateLabel(album.closesAt),
        });
      }
      case 'ENROLLMENTS_PENDING':
        return this.toTeam(tenantId, '/midia/fotos/pessoas', { kind: notice.kind, count: notice.count });
      case 'REMOVAL_REQUEST': {
        const album = await this.album(tenantId, notice.albumId);
        if (!album) return;
        return this.toTeam(tenantId, `/midia/fotos/${album.id}`, { kind: notice.kind, albumTitle: album.title, firstName: notice.memberName });
      }
      case 'PAYMENT_TO_REFUND': {
        const order = await this.prisma.mediaPhotoOrder.findFirst({
          where: { id: notice.orderId, tenantId },
          select: { amountCents: true, package: { select: { album: { select: { id: true, title: true } }, member: { select: MEMBER } } } },
        });
        if (!order) return;
        const { album, member } = order.package;
        return this.toTeam(tenantId, `/midia/fotos/${album.id}`, {
          kind: notice.kind,
          albumTitle: album.title,
          firstName: member.socialName || member.fullName,
          amountLabel: money(order.amountCents),
          reason: REFUND_REASON[notice.why],
        });
      }
    }
  }

  private async packageNotice(tenantId: string, kind: 'OFFER' | 'RELEASED' | 'LAST_DAYS', packageId: string): Promise<void> {
    const pkg = await this.prisma.mediaPhotoPackage.findFirst({
      where: { id: packageId, tenantId },
      include: { album: { select: { id: true, title: true, status: true, closesAt: true } }, member: { select: MEMBER } },
    });
    if (!pkg) return;
    // O job pode sair minutos depois: a oferta pode ter sido liberada ou encerrada nesse meio tempo.
    if (kind === 'RELEASED' ? pkg.status !== 'RELEASED' : pkg.status !== 'OFFERED' || pkg.album.status !== 'PUBLISHED') return;
    // Quem pagou recebe a resposta do próprio pagamento; o resto depende da autorização da pessoa.
    const paid = kind === 'RELEASED' && pkg.releaseReason === 'PAID';
    if (!paid && !(await this.canNotify(tenantId, pkg.memberId))) return;
    const sent = await this.toMember(
      tenantId,
      pkg.member,
      { kind, albumTitle: pkg.album.title, untilLabel: dateLabel(kind === 'RELEASED' ? pkg.downloadUntil : pkg.album.closesAt) },
      pkg.album.id,
    );
    if (sent && kind === 'OFFER') {
      await this.prisma.mediaPhotoPackage.updateMany({ where: { id: pkg.id }, data: { noticeSentAt: new Date() } });
    }
  }

  private async toMember(
    tenantId: string,
    member: NoticeMember,
    data: Pick<PhotoNoticeEmailInput, 'kind' | 'albumTitle' | 'untilLabel' | 'reason'>,
    albumId?: string,
  ): Promise<boolean> {
    if (member.archivedAt || member.status === 'DECEASED') return false;
    const url = await this.albumLink(tenantId, albumId);
    if (!member.email || !url) {
      this.logger.warn(`Aviso ${data.kind} não enviado à ficha ${member.id}: ${member.email ? 'igreja sem origem pública' : 'ficha sem e-mail'}`);
      return false;
    }
    await this.mailer.send(
      buildPhotoNoticeEmail({ ...data, to: member.email, firstName: firstNameOf(member), url, churchName: await this.churchName(tenantId) }),
    );
    return true;
  }

  /** Só volta à fila se ninguém recebeu: senão, quem recebeu receberia de novo. */
  private async toTeam(tenantId: string, path: string, data: Omit<PhotoNoticeEmailInput, 'to' | 'churchName' | 'url'>): Promise<void> {
    const { notifyEmails } = await this.settings.get(tenantId);
    if (notifyEmails.length === 0) {
      this.logger.warn(`Aviso ${data.kind} da igreja ${tenantId}: nenhum e-mail configurado para a equipe das fotos`);
      return;
    }
    const churchName = await this.churchName(tenantId);
    const url = panelUrl(this.config, path);
    const failed: unknown[] = [];
    for (const to of notifyEmails) {
      await this.mailer.send(buildPhotoNoticeEmail({ ...data, to, url, churchName })).catch((err: unknown) => failed.push(err));
    }
    if (failed.length === notifyEmails.length) throw failed[0];
    if (failed.length > 0) this.logger.warn(`Aviso ${data.kind}: ${failed.length} de ${notifyEmails.length} e-mails não saíram`);
  }

  private album(tenantId: string, id: string) {
    return this.prisma.mediaAlbum.findFirst({ where: { id, tenantId }, select: { id: true, title: true, closesAt: true } });
  }

  private async churchName(tenantId: string): Promise<string> {
    return (await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }))?.name ?? '';
  }
}
