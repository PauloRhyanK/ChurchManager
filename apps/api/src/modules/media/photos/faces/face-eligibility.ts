import type { Prisma } from '@prisma/client';
import { isAdult } from './face-rules';

type Db = Pick<Prisma.TransactionClient, 'mediaFaceEnrollment' | 'memberConsent'>;

const ENROLLMENT_SELECT = {
  id: true,
  tenantId: true,
  memberId: true,
  consentId: true,
  photoKey: true,
  declaredBirthDate: true,
  member: { select: { birthDate: true } },
} as const satisfies Prisma.MediaFaceEnrollmentSelect;
export type EnrollmentRow = Prisma.MediaFaceEnrollmentGetPayload<{ select: typeof ENROLLMENT_SELECT }>;

export const findEnrollments = (db: Db, where: Prisma.MediaFaceEnrollmentWhereInput): Promise<EnrollmentRow[]> =>
  db.mediaFaceEnrollment.findMany({ where, select: ENROLLMENT_SELECT, orderBy: { id: 'asc' } });

/** Ids de cadastro cujo consentimento "Encontrar minhas fotos" está em vigor agora. */
export async function withLiveConsent(db: Db, rows: EnrollmentRow[]): Promise<Set<string>> {
  const live = await db.memberConsent.findMany({
    where: { id: { in: rows.map((r) => r.consentId) }, purpose: 'PHOTO_SEARCH', revokedAt: null },
    select: { id: true, tenantId: true, memberId: true },
  });
  const byId = new Map(live.map((c) => [c.id, c]));
  return new Set(
    rows.filter((r) => byId.get(r.consentId)?.memberId === r.memberId && byId.get(r.consentId)?.tenantId === r.tenantId).map((r) => r.id),
  );
}

/**
 * Quem pode ser buscado agora: cadastro ativo, consentimento em vigor, maior de 18 (pela ficha; sem
 * data nela, pela informada no cadastro), nem arquivado nem falecido. Conferido a cada busca: a
 * ficha pode ter mudado depois do cadastro.
 */
export async function findSearchable(db: Db, tenantId: string, memberId?: string): Promise<EnrollmentRow[]> {
  const rows = await findEnrollments(db, {
    tenantId,
    ...(memberId ? { memberId } : {}),
    status: 'ACTIVE',
    member: { tenantId, archivedAt: null, status: { not: 'DECEASED' } },
  });
  if (rows.length === 0) return [];
  const live = await withLiveConsent(db, rows);
  return rows.filter((r) => live.has(r.id) && isAdult(r.member.birthDate ?? r.declaredBirthDate));
}
