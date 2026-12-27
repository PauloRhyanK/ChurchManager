import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { MediaCollectionType, Prisma } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { depthOf, descendantIds, MAX_COLLECTION_DEPTH, moveProblem } from './collection-tree';
import type { CreateCollectionDto, UpdateCollectionDto } from './dto/library.dto';

export type CollectionNode = {
  id: string;
  parentId: string | null;
  type: MediaCollectionType;
  name: string;
  sortOrder: number;
  assetCount: number;
  coverUrl: string | null;
};

type CollectionRow = {
  id: string;
  parentId: string | null;
  type: MediaCollectionType;
  name: string;
  sortOrder: number;
  coverAssetId: string | null;
};

const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 };
const BRAND_NAME = 'Marca';
const NOT_FOUND = 'Coleção não encontrada.';
const lockKey = (tenantId: string) => `media-collections-${tenantId}`;
const sameName = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { sensitivity: 'accent' }) === 0;

@Injectable()
export class MediaCollectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly audit: AuditService,
  ) {}

  /** Árvore inteira, com "Marca" (criada na primeira leitura) no topo. */
  async tree(tenantId: string): Promise<CollectionNode[]> {
    const brand = { type: MediaCollectionType.BRAND, name: BRAND_NAME };
    const existing = await this.prisma.mediaCollection.findFirst({
      where: { tenantId, type: brand.type, parentId: null },
      select: { id: true },
    });
    if (!existing) await this.ensureSystemCollection(tenantId, brand);
    const rows = await this.rows(this.prisma, tenantId);
    const nodes = await this.toNodes(tenantId, rows);
    return nodes.sort(
      (a, b) =>
        Number(b.type === MediaCollectionType.BRAND) - Number(a.type === MediaCollectionType.BRAND) ||
        a.sortOrder - b.sortOrder ||
        a.name.localeCompare(b.name, 'pt-BR'),
    );
  }

  async create(user: AuthUser, dto: CreateCollectionDto): Promise<CollectionNode> {
    const tenantId = user.tenantId;
    const created = await this.locked(tenantId, async (tx) => {
      const rows = await this.rows(tx, tenantId);
      const parentId = dto.parentId ?? null;
      if (parentId !== null) {
        if (!rows.some((r) => r.id === parentId)) throw new BadRequestException('A coleção de destino não existe.');
        if (depthOf(rows, parentId) >= MAX_COLLECTION_DEPTH) throw tooDeep();
      }
      this.assertUniqueName(rows, parentId, dto.name, null);
      return tx.mediaCollection.create({
        data: { tenantId, parentId, name: dto.name, type: MediaCollectionType.MANUAL, createdById: user.userId },
        select: ROW_SELECT,
      });
    });
    return (await this.toNodes(tenantId, [created]))[0];
  }

  async update(user: AuthUser, id: string, dto: UpdateCollectionDto): Promise<CollectionNode> {
    const tenantId = user.tenantId;
    const updated = await this.locked(tenantId, async (tx) => {
      const rows = await this.rows(tx, tenantId);
      const current = rows.find((r) => r.id === id);
      if (!current) throw new NotFoundException(NOT_FOUND);

      const movesOrRenames = dto.name !== undefined || dto.parentId !== undefined;
      if (movesOrRenames && current.type !== MediaCollectionType.MANUAL) {
        throw new ConflictException('Só coleções criadas à mão podem ser renomeadas ou movidas.');
      }

      const data: Prisma.MediaCollectionUncheckedUpdateInput = {};
      if (dto.parentId !== undefined) {
        const parentId = dto.parentId;
        if (parentId !== null && !rows.some((r) => r.id === parentId)) {
          throw new BadRequestException('A coleção de destino não existe.');
        }
        const problem = moveProblem(rows, id, parentId);
        if (problem === 'CYCLE') throw new ConflictException('Uma coleção não pode ser movida para dentro dela mesma.');
        if (problem === 'TOO_DEEP') throw tooDeep();
        data.parentId = parentId;
      }
      const name = dto.name ?? current.name;
      const parentId = dto.parentId !== undefined ? dto.parentId : current.parentId;
      if (movesOrRenames) this.assertUniqueName(rows, parentId, name, id);
      if (dto.name !== undefined) data.name = dto.name;
      if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
      if (dto.coverAssetId !== undefined) {
        if (dto.coverAssetId !== null) {
          // Só arquivo da igreja que está no acervo (`inLibrary`): foto de álbum não vira capa.
          const cover = await tx.mediaAsset.findFirst({
            where: { id: dto.coverAssetId, tenantId, inLibrary: true },
            select: { id: true },
          });
          if (!cover) throw new BadRequestException('O arquivo escolhido como capa não existe no acervo.');
        }
        data.coverAssetId = dto.coverAssetId;
      }

      // Só o que mudou de fato: corpo vazio ou valores iguais não escrevem nem auditam.
      const changed = (Object.keys(data) as (keyof CollectionRow)[]).filter((k) => data[k] !== current[k]);
      if (changed.length === 0) return current;
      const row = await tx.mediaCollection.update({ where: { id }, data: pick(data, changed), select: ROW_SELECT });
      await this.audit.record(
        {
          tenantId,
          actor: { id: user.userId },
          module: 'media',
          entityType: 'MediaCollection',
          entityId: id,
          action: 'UPDATE',
          before: pick(current, changed),
          after: pick(row, changed),
        },
        tx,
      );
      return row;
    });
    return (await this.toNodes(tenantId, [updated]))[0];
  }

  async remove(user: AuthUser, id: string): Promise<void> {
    const tenantId = user.tenantId;
    await this.locked(tenantId, async (tx) => {
      const rows = await this.rows(tx, tenantId);
      const current = rows.find((r) => r.id === id);
      if (!current) throw new NotFoundException(NOT_FOUND);
      if (current.type !== MediaCollectionType.MANUAL) {
        throw new ConflictException('Só coleções criadas à mão podem ser excluídas.');
      }
      if (rows.some((r) => r.parentId === id)) {
        throw new ConflictException('A coleção tem subcoleções. Mova ou exclua antes.');
      }
      if ((await tx.mediaAsset.count({ where: { tenantId, collectionId: id } })) > 0) {
        throw new ConflictException('A coleção ainda tem arquivos (inclusive arquivados). Mova antes.');
      }
      if ((await tx.mediaUploadLink.count({ where: { tenantId, collectionId: id } })) > 0) {
        throw new ConflictException('A coleção tem links de envio. Exclua os links antes.');
      }
      await tx.mediaCollection.deleteMany({ where: { id, tenantId } });
      await this.audit.record(
        {
          tenantId,
          actor: { id: user.userId },
          module: 'media',
          entityType: 'MediaCollection',
          entityId: id,
          action: 'DELETE',
          before: { name: current.name, parentId: current.parentId },
        },
        tx,
      );
    });
  }

  /** Ids da coleção, com as descendentes se `includeChildren`. */
  async scopeIds(tenantId: string, collectionId: string, includeChildren: boolean): Promise<string[]> {
    const rows = await this.rows(this.prisma, tenantId);
    if (!rows.some((r) => r.id === collectionId)) throw new NotFoundException(NOT_FOUND);
    return includeChildren ? descendantIds(rows, collectionId) : [collectionId];
  }

  /**
   * Devolve a coleção de sistema, criando-a se faltar. Com `refId` procura por
   * `(tenantId, type, refId)`; sem ele, por `(tenantId, type, parentId, name)` sem diferenciar maiúsculas.
   * Achou: não altera nada.
   */
  async ensureSystemCollection(
    tenantId: string,
    input: { type: MediaCollectionType; name: string; parentId?: string | null; refId?: string | null },
  ): Promise<{ id: string }> {
    const parentId = input.parentId ?? null;
    const refId = input.refId ?? null;
    const where: Prisma.MediaCollectionWhereInput = refId
      ? { tenantId, type: input.type, refId }
      : { tenantId, type: input.type, parentId, name: { equals: input.name, mode: 'insensitive' } };
    return this.locked(tenantId, async (tx) => {
      const found = await tx.mediaCollection.findFirst({ where, select: { id: true } });
      if (found) return { id: found.id };
      const created = await tx.mediaCollection.create({
        data: { tenantId, type: input.type, name: input.name, parentId, refId },
        select: { id: true },
      });
      return { id: created.id };
    });
  }

  /** Transação que serializa as escritas da árvore da igreja. Nada de storage aqui dentro. */
  private locked<T>(tenantId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey(tenantId)}))`;
        return fn(tx);
      },
      TX_OPTIONS,
    );
  }

  private rows(db: Pick<Prisma.TransactionClient, 'mediaCollection'>, tenantId: string): Promise<CollectionRow[]> {
    return db.mediaCollection.findMany({ where: { tenantId }, select: ROW_SELECT });
  }

  private assertUniqueName(rows: CollectionRow[], parentId: string | null, name: string, selfId: string | null): void {
    if (rows.some((r) => r.id !== selfId && r.parentId === parentId && sameName(r.name, name))) {
      throw new ConflictException('Já existe uma coleção com esse nome neste nível.');
    }
  }

  private async toNodes(tenantId: string, rows: CollectionRow[]): Promise<CollectionNode[]> {
    const ids = rows.map((r) => r.id);
    const counts = await this.prisma.mediaAsset.groupBy({
      by: ['collectionId'],
      where: { tenantId, collectionId: { in: ids }, inLibrary: true, status: 'ACTIVE', archivedAt: null },
      _count: { _all: true },
    });
    const countOf = new Map(counts.map((c) => [c.collectionId, c._count._all]));

    const coverIds = rows.flatMap((r) => (r.coverAssetId ? [r.coverAssetId] : []));
    const thumbOf = new Map<string, string | null>();
    if (coverIds.length > 0) {
      const covers = await this.prisma.mediaAsset.findMany({
        where: { tenantId, id: { in: coverIds } },
        select: { id: true, thumbKey: true },
      });
      for (const c of covers) thumbOf.set(c.id, c.thumbKey);
    }
    return Promise.all(
      rows.map(async (r) => ({
        id: r.id,
        parentId: r.parentId,
        type: r.type,
        name: r.name,
        sortOrder: r.sortOrder,
        assetCount: countOf.get(r.id) ?? 0,
        coverUrl: await this.signed(r.coverAssetId ? (thumbOf.get(r.coverAssetId) ?? null) : null),
      })),
    );
  }

  private async signed(key: string | null): Promise<string | null> {
    if (!key) return null;
    return this.storage.getStableSignedUrl(key).catch(() => null);
  }
}

const ROW_SELECT = { id: true, parentId: true, type: true, name: true, sortOrder: true, coverAssetId: true } as const;

const tooDeep = () => new ConflictException(`A árvore de coleções tem no máximo ${MAX_COLLECTION_DEPTH} níveis.`);

function pick<T extends object>(row: T, keys: (keyof CollectionRow)[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((k) => [k, (row as Record<string, unknown>)[k]]));
}
