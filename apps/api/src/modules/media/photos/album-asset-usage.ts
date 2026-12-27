import type { Prisma } from '@prisma/client';

/**
 * Arquivos em uso numa demanda: material anexado (`MediaTaskAsset`) ou arquivo de uma entrega
 * (`MediaDeliverableFile`). É o único lugar que conhece essa regra.
 */
export async function findAssetsInUse(
  db: Pick<Prisma.TransactionClient, 'mediaTaskAsset' | 'mediaDeliverableFile'>,
  tenantId: string,
  assetIds: string[],
): Promise<string[]> {
  const where = { tenantId, assetId: { in: assetIds } };
  const materials = await db.mediaTaskAsset.findMany({ where, select: { assetId: true } });
  const files = await db.mediaDeliverableFile.findMany({ where, select: { assetId: true } });
  return [...new Set([...materials, ...files].map((r) => r.assetId))];
}
