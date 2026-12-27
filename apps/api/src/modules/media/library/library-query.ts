import type { Prisma } from '@prisma/client';
import { LIBRARY_STATUSES, type ListAssetsQueryDto } from './dto/library.dto';

export { LIBRARY_STATUSES };

/** Brasília é UTC−3 o ano todo (sem horário de verão): o dia local começa às 03:00Z. */
const DAY_MS = 86_400_000;
const dayStart = (day: string) => new Date(`${day}T03:00:00.000Z`);

/** Busca livre: título, nome original, crédito e nome de etiqueta, sem diferenciar maiúsculas. */
export function buildSearchWhere(q: string | undefined): Prisma.MediaAssetWhereInput {
  if (!q) return {};
  const c = { contains: q, mode: 'insensitive' as const };
  return { OR: [{ title: c }, { originalName: c }, { creditName: c }, { tags: { some: { tag: { name: c } } } }] };
}

/** Base de toda contagem: igreja, acervo, busca e coleção (`undefined` = sem filtro; `null` = sem coleção). */
export function buildFacetBase(
  tenantId: string,
  q: string | undefined,
  collectionIds: string[] | null | undefined,
): Prisma.MediaAssetWhereInput {
  const where: Prisma.MediaAssetWhereInput = { tenantId, inLibrary: true, ...buildSearchWhere(q) };
  if (collectionIds === null) where.collectionId = null;
  else if (collectionIds !== undefined) where.collectionId = { in: collectionIds };
  return where;
}

export function buildAssetWhere(
  tenantId: string,
  q: ListAssetsQueryDto,
  collectionIds: string[] | null | undefined,
): Prisma.MediaAssetWhereInput {
  const where = buildFacetBase(tenantId, q.q, collectionIds);
  where.archivedAt = q.archived ? { not: null } : null;
  where.status = { in: q.status ?? (q.archived ? [...LIBRARY_STATUSES] : ['ACTIVE']) };
  if (q.kind) where.kind = { in: q.kind };
  if (q.usage) where.usage = { in: q.usage };
  if (q.source) where.source = { in: q.source };
  if (q.ministryId) where.ministryId = q.ministryId;
  if (q.eventId) where.eventId = q.eventId;
  if (q.worshipServiceId) where.worshipServiceId = q.worshipServiceId;
  if (q.uploadLinkId) where.uploadLinkId = q.uploadLinkId;
  if (q.uploadBatchId) where.uploadBatchId = q.uploadBatchId;
  if (q.uploadedById) where.uploadedById = q.uploadedById;
  if (q.tagIds?.length) where.AND = q.tagIds.map((tagId) => ({ tags: { some: { tagId } } }));
  if (q.capturedFrom || q.capturedTo) {
    where.capturedAt = {
      ...(q.capturedFrom ? { gte: dayStart(q.capturedFrom) } : {}),
      ...(q.capturedTo ? { lt: new Date(dayStart(q.capturedTo).getTime() + DAY_MS) } : {}),
    };
  }
  return where;
}

export function buildAssetOrderBy(q: { sort?: string; dir?: 'asc' | 'desc' }): Prisma.MediaAssetOrderByWithRelationInput[] {
  if (q.sort === 'created') return [{ createdAt: q.dir ?? 'desc' }, { id: 'desc' }];
  if (q.sort === 'title') return [{ title: q.dir ?? 'asc' }, { id: 'asc' }];
  return [{ capturedAt: { sort: q.dir ?? 'desc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'desc' }];
}
