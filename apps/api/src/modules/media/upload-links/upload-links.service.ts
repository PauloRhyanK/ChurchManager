import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MediaUploadLink, Prisma } from '@prisma/client';
import { type Paged, pageArgs, toPaged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { generateAccessToken } from '../../access/access-token.util';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { panelUrl } from './panel-url';
import { renderUploadLinkQr } from './upload-link-qr';
import type { CreateUploadLinkDto, ListUploadLinksQueryDto, UpdateUploadLinkDto, UploadLinkDto } from './upload-links.dto';
import { RECEIVED_STATUSES, defaultConsentText, uploadLinkState, type UploadLinkState } from './upload-links.rules';

const NOT_FOUND = 'Link não encontrado.';
const INCLUDE = { collection: { select: { id: true, name: true } } } as const;
type LinkRow = MediaUploadLink & { collection: { id: string; name: string } };

/** O que a auditoria guarda de um link: tudo que se edita, nunca o token. */
const AUDITED = ['title', 'message', 'consentText', 'acceptVideo', 'maxFilesPerSender', 'expiresAt', 'notifyEmails'] as const;
type Audited = Pick<MediaUploadLink, (typeof AUDITED)[number]>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function stateWhere(state: UploadLinkState | undefined, now: Date): Prisma.MediaUploadLinkWhereInput {
  if (state === 'REVOKED') return { revokedAt: { not: null } };
  if (state === 'EXPIRED') return { revokedAt: null, expiresAt: { lte: now } };
  if (state === 'ACTIVE') return { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
  return {};
}

/** Links de envio no painel: criar, editar, revogar, reativar, apagar e QR Code. */
@Injectable()
export class UploadLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  async list(user: AuthUser, q: ListUploadLinksQueryDto): Promise<Paged<UploadLinkDto>> {
    const where: Prisma.MediaUploadLinkWhereInput = { tenantId: user.tenantId, ...stateWhere(q.state, new Date()) };
    if (q.collectionId) where.collectionId = q.collectionId;
    if (q.q) where.title = { contains: q.q, mode: 'insensitive' };
    const [rows, total] = await Promise.all([
      this.prisma.mediaUploadLink.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(q),
      }),
      this.prisma.mediaUploadLink.count({ where }),
    ]);
    return toPaged(await this.toDtos(user, rows), total, q);
  }

  async defaults(user: AuthUser): Promise<{ consentText: string; notifyEmails: string[] }> {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: user.tenantId }, select: { name: true } });
    if (!tenant) throw new NotFoundException('Igreja não encontrada.');
    return { consentText: defaultConsentText(tenant.name), notifyEmails: [user.email] };
  }

  async create(user: AuthUser, dto: CreateUploadLinkDto): Promise<UploadLinkDto> {
    const collection = await this.prisma.mediaCollection.findFirst({
      where: { id: dto.collectionId, tenantId: user.tenantId },
      select: { id: true, type: true },
    });
    if (!collection) throw new NotFoundException('Coleção não encontrada.');
    if (collection.type !== 'MANUAL') {
      throw new BadRequestException('O link de envio só vale para coleção criada pela equipe.');
    }
    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    this.assertFuture(expiresAt);
    const author = await this.prisma.adminUser.findUnique({
      where: { id: user.userId },
      select: { name: true, email: true },
    });
    const data = {
      title: dto.title,
      message: dto.message ?? null,
      consentText: dto.consentText,
      acceptVideo: dto.acceptVideo ?? true,
      maxFilesPerSender: dto.maxFilesPerSender ?? 200,
      expiresAt,
      notifyEmails: dto.notifyEmails ?? [user.email],
    } satisfies Audited;
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.mediaUploadLink.create({
        data: {
          ...data,
          tenantId: user.tenantId,
          collectionId: collection.id,
          token: generateAccessToken(),
          createdById: user.userId,
          createdByName: (author?.name?.trim() || author?.email || user.email).slice(0, 255),
        },
        include: INCLUDE,
      });
      await this.record(tx, user, created.id, 'CREATE', { after: { ...data, collectionId: collection.id } });
      return created;
    });
    return this.toDto(user, row);
  }

  async get(user: AuthUser, id: string): Promise<UploadLinkDto> {
    return this.toDto(user, await this.findOrThrow(user, id));
  }

  async update(user: AuthUser, id: string, dto: UpdateUploadLinkDto): Promise<UploadLinkDto> {
    const row = await this.findOrThrow(user, id);
    const wanted: Partial<Audited> = {
      title: dto.title,
      message: dto.message,
      consentText: dto.consentText,
      acceptVideo: dto.acceptVideo,
      maxFilesPerSender: dto.maxFilesPerSender,
      expiresAt: typeof dto.expiresAt === 'string' ? new Date(dto.expiresAt) : dto.expiresAt,
      notifyEmails: dto.notifyEmails,
    };
    const changed = AUDITED.filter((k) => wanted[k] !== undefined && !same(wanted[k], row[k]));
    if (changed.length === 0) return this.toDto(user, row);
    // Só a validade nova precisa estar no futuro: editar o título de um link vencido continua valendo.
    if (changed.includes('expiresAt')) this.assertFuture(wanted.expiresAt ?? null);
    const pick = (from: Partial<Audited>) => Object.fromEntries(changed.map((k) => [k, from[k]]));
    return this.write(user, id, pick(wanted), 'UPDATE', { before: pick(row), after: pick(wanted) });
  }

  async revoke(user: AuthUser, id: string): Promise<UploadLinkDto> {
    const row = await this.findOrThrow(user, id);
    return row.revokedAt ? this.toDto(user, row) : this.write(user, id, { revokedAt: new Date() }, 'REVOKE');
  }

  async reactivate(user: AuthUser, id: string): Promise<UploadLinkDto> {
    const row = await this.findOrThrow(user, id);
    return row.revokedAt ? this.write(user, id, { revokedAt: null }, 'REACTIVATE') : this.toDto(user, row);
  }

  /** Só link que nunca recebeu nada; os demais ficam revogados, para o histórico dos lotes. */
  async remove(user: AuthUser, id: string): Promise<{ deleted: true }> {
    const row = await this.findOrThrow(user, id);
    await this.prisma.$transaction(async (tx) => {
      // `batches: none` no próprio DELETE: um lote aberto neste instante não some em cascata.
      const { count } = await tx.mediaUploadLink.deleteMany({
        where: { id, tenantId: user.tenantId, batches: { none: {} } },
      });
      if (count !== 1) throw new ConflictException('Este link já recebeu envios. Revogue em vez de apagar.');
      await this.record(tx, user, id, 'DELETE', { before: { title: row.title, collectionId: row.collectionId } });
    });
    return { deleted: true };
  }

  async qr(user: AuthUser, id: string): Promise<{ svg: string; pngDataUrl: string }> {
    return renderUploadLinkQr(this.url(user, (await this.findOrThrow(user, id)).token));
  }

  private async write(
    user: AuthUser,
    id: string,
    data: Prisma.MediaUploadLinkUpdateInput,
    action: string,
    log: { before?: unknown; after?: unknown } = {},
  ): Promise<UploadLinkDto> {
    const row = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.mediaUploadLink.updateMany({ where: { id, tenantId: user.tenantId }, data });
      if (count !== 1) throw new NotFoundException(NOT_FOUND);
      await this.record(tx, user, id, action, log);
      return tx.mediaUploadLink.findFirstOrThrow({ where: { id, tenantId: user.tenantId }, include: INCLUDE });
    });
    return this.toDto(user, row);
  }

  private record(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    entityId: string,
    action: string,
    log: { before?: unknown; after?: unknown },
  ) {
    return this.audit.record(
      { tenantId: user.tenantId, actor: { id: user.userId }, module: 'media', entityType: 'MediaUploadLink', entityId, action, ...log },
      tx,
    );
  }

  private assertFuture(expiresAt: Date | null): void {
    if (expiresAt && expiresAt.getTime() <= Date.now()) throw new BadRequestException('A validade não pode estar no passado.');
  }

  private async findOrThrow(user: AuthUser, id: string): Promise<LinkRow> {
    const row = await this.prisma.mediaUploadLink.findFirst({ where: { id, tenantId: user.tenantId }, include: INCLUDE });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }

  private url(user: AuthUser, token: string): string {
    return panelUrl(this.config, `/p/${user.tenantSlug}/enviar/${token}`);
  }

  private async toDto(user: AuthUser, row: LinkRow): Promise<UploadLinkDto> {
    return (await this.toDtos(user, [row]))[0];
  }

  private async toDtos(user: AuthUser, rows: LinkRow[]): Promise<UploadLinkDto[]> {
    if (rows.length === 0) return [];
    const where = { tenantId: user.tenantId, uploadLinkId: { in: rows.map((r) => r.id) } };
    const [batches, files] = await Promise.all([
      this.prisma.mediaUploadBatch.groupBy({ by: ['uploadLinkId'], where, _count: { _all: true } }),
      this.prisma.mediaAsset.groupBy({
        by: ['uploadLinkId', 'status'],
        where: { ...where, status: { in: RECEIVED_STATUSES } },
        _count: { _all: true },
      }),
    ]);
    return rows.map((r) => {
      const own = files.filter((f) => f.uploadLinkId === r.id);
      return {
        id: r.id,
        title: r.title,
        message: r.message,
        collection: { id: r.collection.id, name: r.collection.name },
        consentText: r.consentText,
        acceptVideo: r.acceptVideo,
        maxFilesPerSender: r.maxFilesPerSender,
        expiresAt: r.expiresAt?.toISOString() ?? null,
        revokedAt: r.revokedAt?.toISOString() ?? null,
        state: uploadLinkState(r),
        notifyEmails: r.notifyEmails,
        url: this.url(user, r.token),
        counts: {
          batches: batches.find((b) => b.uploadLinkId === r.id)?._count._all ?? 0,
          files: own.reduce((sum, f) => sum + f._count._all, 0),
          inReview: own.find((f) => f.status === 'IN_REVIEW')?._count._all ?? 0,
        },
        createdBy: r.createdById ? { id: r.createdById, name: r.createdByName ?? '' } : null,
        createdAt: r.createdAt.toISOString(),
      };
    });
  }
}
