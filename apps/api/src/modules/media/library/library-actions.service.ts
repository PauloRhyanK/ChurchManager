import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { MediaAssetKind, MediaAssetUsage, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { mediaAccess } from '../access/media-access';
import { MEDIA_ASSET_INCLUDE, type MediaAssetDto, type MediaAssetRow } from '../assets/media-asset.dto';
import { MediaAssetsService } from '../assets/media-assets.service';
import type { BatchAssetsDto, ReviewAssetDto, UpdateAssetDto } from './dto/library.dto';
import { LibraryAssetsService } from './library-assets.service';
import { MediaTagsService } from './media-tags.service';
import { MAX_TAGS_PER_ASSET, tagSlug, uniqueTagNames } from './tag-names';

const BATCH_TX = { maxWait: 10_000, timeout: 20_000 };
const FIXED_KINDS: MediaAssetKind[] = ['VIDEO', 'AUDIO'];

type Tx = Prisma.TransactionClient;
type Actor = { id: string; name?: string | null };
/** O que gravar num arquivo: colunas, lista de etiquetas (substitui) e a ação da auditoria. */
type Plan = { data: Record<string, unknown>; tagNames?: string[]; action: string };

const same = (a: unknown, b: unknown) =>
  a instanceof Date || b instanceof Date ? (a as Date | null)?.getTime() === (b as Date | null)?.getTime() : a === b;
const tagNamesOf = (row: MediaAssetRow) => row.tags.map((t) => t.tag.name);
const slugSet = (names: string[]) => [...new Set(names.map(tagSlug))].sort().join('|');

@Injectable()
export class LibraryActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly library: LibraryAssetsService,
    private readonly assets: MediaAssetsService,
    private readonly tags: MediaTagsService,
    private readonly audit: AuditService,
  ) {}

  async update(user: AuthUser, id: string, dto: UpdateAssetDto): Promise<MediaAssetDto> {
    const row = await this.library.findInLibraryOrThrow(user.tenantId, id);
    await this.checkRefs(user.tenantId, dto);
    const data: Record<string, unknown> = {};
    for (const k of ['title', 'description', 'kind', 'usage', 'collectionId', 'ministryId', 'eventId', 'worshipServiceId', 'creditName'] as const) {
      if (dto[k] !== undefined) data[k] = dto[k];
    }
    if (dto.capturedAt !== undefined) data.capturedAt = dto.capturedAt === null ? null : new Date(dto.capturedAt);
    this.guard(user, row, dto.kind, dto.usage);
    await this.run(user, { id: user.userId }, row, { data, action: 'UPDATE' });
    return this.reload(user, id);
  }

  async setTags(user: AuthUser, id: string, names: string[]): Promise<MediaAssetDto> {
    const row = await this.library.findInLibraryOrThrow(user.tenantId, id);
    const tagNames = uniqueTagNames(names);
    if (tagNames.length > MAX_TAGS_PER_ASSET) throw new BadRequestException(`Use no máximo ${MAX_TAGS_PER_ASSET} etiquetas.`);
    await this.run(user, { id: user.userId }, row, { data: {}, tagNames, action: 'UPDATE' });
    return this.reload(user, id);
  }

  async setArchived(user: AuthUser, id: string, archived: boolean): Promise<MediaAssetDto> {
    const row = await this.library.findInLibraryOrThrow(user.tenantId, id);
    const plan = this.archivePlan(row, archived);
    if (plan) {
      await this.run(user, { id: user.userId }, row, plan);
      return this.reload(user, id);
    }
    return this.assets.toDto(row, user);
  }

  async review(user: AuthUser, id: string, dto: ReviewAssetDto): Promise<MediaAssetDto> {
    const row = await this.library.findInLibraryOrThrow(user.tenantId, id);
    await this.checkRefs(user.tenantId, dto);
    const plan = this.reviewPlan(user, row, dto.decision, dto);
    await this.run(user, { id: user.userId }, row, plan);
    return this.reload(user, id);
  }

  /** Tudo ou nada: valida todos os arquivos antes de gravar e grava numa transação só. */
  async batch(user: AuthUser, dto: BatchAssetsDto): Promise<{ updated: number }> {
    this.requireFields(dto);
    await this.checkRefs(user.tenantId, dto);
    const rows = await this.prisma.mediaAsset.findMany({
      where: { id: { in: dto.ids }, tenantId: user.tenantId, inLibrary: true },
      include: MEDIA_ASSET_INCLUDE,
    });
    if (rows.length < dto.ids.length) throw new NotFoundException('Arquivo não encontrado.');
    const plans = rows.map((row) => ({ row, plan: this.batchPlan(user, row, dto) }));
    const who = await this.prisma.adminUser.findUnique({ where: { id: user.userId }, select: { name: true, email: true } });
    const actor: Actor = { id: user.userId, name: who?.name?.trim() || who?.email || null };
    await this.prisma.$transaction(async (tx) => {
      for (const { row, plan } of plans) if (plan) await this.commit(tx, user.tenantId, actor, row, plan);
    }, BATCH_TX);
    return { updated: dto.ids.length };
  }

  private requireFields(dto: BatchAssetsDto): void {
    const missing =
      (dto.action === 'MOVE' && dto.collectionId === undefined) ||
      ((dto.action === 'ADD_TAGS' || dto.action === 'REMOVE_TAGS') && uniqueTagNames(dto.tagNames ?? []).length === 0) ||
      (dto.action === 'SET_USAGE' && !dto.usage) ||
      (dto.action === 'SET_KIND' && !dto.kind) ||
      (dto.action === 'REJECT' && !dto.reason);
    if (missing) throw new BadRequestException('Faltam dados para esta ação.');
  }

  /** `null` = nada a gravar neste arquivo (já estava como pedido). Lança 409/403 se não puder. */
  private batchPlan(user: AuthUser, row: MediaAssetRow, dto: BatchAssetsDto): Plan | null {
    const current = tagNamesOf(row);
    switch (dto.action) {
      case 'MOVE':
        return { data: { collectionId: dto.collectionId }, action: 'UPDATE' };
      case 'ADD_TAGS': {
        const tagNames = uniqueTagNames([...current, ...(dto.tagNames ?? [])]);
        if (tagNames.length > MAX_TAGS_PER_ASSET) {
          throw new ConflictException(`"${row.title}" passaria de ${MAX_TAGS_PER_ASSET} etiquetas.`);
        }
        return { data: {}, tagNames, action: 'UPDATE' };
      }
      case 'REMOVE_TAGS': {
        const out = new Set((dto.tagNames ?? []).map(tagSlug));
        return { data: {}, tagNames: current.filter((n) => !out.has(tagSlug(n))), action: 'UPDATE' };
      }
      case 'SET_USAGE':
        this.guard(user, row, undefined, dto.usage);
        return { data: { usage: dto.usage }, action: 'UPDATE' };
      case 'SET_KIND':
        this.guard(user, row, dto.kind, undefined);
        return { data: { kind: dto.kind }, action: 'UPDATE' };
      case 'ARCHIVE':
      case 'RESTORE':
        return this.archivePlan(row, dto.action === 'ARCHIVE');
      case 'APPROVE':
        return this.reviewPlan(user, row, 'APPROVE', dto);
      case 'REJECT':
        return this.reviewPlan(user, row, 'REJECT', dto);
    }
  }

  private archivePlan(row: MediaAssetRow, archived: boolean): Plan | null {
    if ((row.archivedAt !== null) === archived) return null;
    return { data: { archivedAt: archived ? new Date() : null }, action: archived ? 'ARCHIVE' : 'RESTORE' };
  }

  private reviewPlan(
    user: AuthUser,
    row: MediaAssetRow,
    decision: 'APPROVE' | 'REJECT',
    o: { reason?: string; collectionId?: string | null; usage?: MediaAssetUsage; tagNames?: string[] },
  ): Plan {
    if (row.status !== 'IN_REVIEW') throw new ConflictException('Só arquivos em revisão podem ser aprovados ou recusados.');
    const reviewed = { reviewedById: user.userId, reviewedAt: new Date() };
    if (decision === 'REJECT') return { data: { ...reviewed, status: 'REJECTED', rejectReason: o.reason }, action: 'REJECT' };
    this.guard(user, row, undefined, o.usage);
    const data: Record<string, unknown> = { ...reviewed, status: 'ACTIVE', rejectReason: null };
    if (o.collectionId) data.collectionId = o.collectionId;
    if (o.usage) data.usage = o.usage;
    return { data, tagNames: o.tagNames && uniqueTagNames(o.tagNames), action: 'APPROVE' };
  }

  /** Decisão 5 (vídeo e áudio não mudam de tipo) e Decisão 6 (só a coordenação muda o uso de um restrito). */
  private guard(user: AuthUser, row: MediaAssetRow, kind?: MediaAssetKind, usage?: MediaAssetUsage): void {
    if (kind && kind !== row.kind && (FIXED_KINDS.includes(kind) || FIXED_KINDS.includes(row.kind))) {
      throw new ConflictException('Vídeo e áudio não mudam de tipo por edição.');
    }
    if (usage && usage !== row.usage && row.usage === 'RESTRICTED' && !mediaAccess(user).isAdmin) {
      throw new ForbiddenException('Arquivo restrito à coordenação.');
    }
  }

  private async checkRefs(
    tenantId: string,
    o: { collectionId?: string | null; ministryId?: string | null; eventId?: string | null; worshipServiceId?: string | null },
  ): Promise<void> {
    const where = (id: string) => ({ where: { id, tenantId }, select: { id: true } });
    const checks: [string | null | undefined, () => Promise<unknown>, string][] = [
      [o.collectionId, () => this.prisma.mediaCollection.findFirst(where(o.collectionId!)), 'Coleção não encontrada.'],
      [o.ministryId, () => this.prisma.ministry.findFirst(where(o.ministryId!)), 'Ministério não encontrado.'],
      [o.eventId, () => this.prisma.event.findFirst(where(o.eventId!)), 'Evento não encontrado.'],
      [o.worshipServiceId, () => this.prisma.worshipService.findFirst(where(o.worshipServiceId!)), 'Culto não encontrado.'],
    ];
    for (const [id, find, message] of checks) {
      if (id && !(await find())) throw new BadRequestException(message);
    }
  }

  private run(user: AuthUser, actor: Actor, row: MediaAssetRow, plan: Plan) {
    return this.prisma.$transaction((tx) => this.commit(tx, user.tenantId, actor, row, plan));
  }

  /** Grava só o que mudou (colunas e etiquetas) e audita com antes e depois; sem mudança, não faz nada. */
  private async commit(tx: Tx, tenantId: string, actor: Actor, row: MediaAssetRow, plan: Plan): Promise<void> {
    const current = row as unknown as Record<string, unknown>;
    const data: Record<string, unknown> = {};
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(plan.data)) {
      if (v === undefined || same(current[k], v)) continue;
      data[k] = v;
      before[k] = current[k] ?? null;
      after[k] = v;
    }
    const retag = plan.tagNames !== undefined && slugSet(plan.tagNames) !== slugSet(tagNamesOf(row));
    if (retag) {
      before.tags = tagNamesOf(row);
      after.tags = plan.tagNames;
    }
    if (Object.keys(data).length === 0 && !retag) return;
    if (Object.keys(data).length > 0) await tx.mediaAsset.update({ where: { id: row.id }, data });
    if (retag) {
      const found = await this.tags.resolve(tx, tenantId, plan.tagNames!);
      await tx.mediaAssetTag.deleteMany({ where: { assetId: row.id } });
      if (found.length) {
        await tx.mediaAssetTag.createMany({ data: found.map((t) => ({ assetId: row.id, tagId: t.id, tenantId })) });
      }
    }
    await this.audit.record(
      { tenantId, actor, module: 'media', entityType: 'MediaAsset', entityId: row.id, action: plan.action, before, after },
      tx,
    );
  }

  private async reload(user: AuthUser, id: string): Promise<MediaAssetDto> {
    return this.assets.toDto(await this.library.findInLibraryOrThrow(user.tenantId, id), user);
  }
}
