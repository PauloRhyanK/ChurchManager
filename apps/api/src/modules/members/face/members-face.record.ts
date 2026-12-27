import { Prisma } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';

export const FACE_USE_CONTEXTS = ['EVENT_CHECKIN', 'EVENT_KIOSK', 'SCHEDULE_CHECKIN', 'CELL_ATTENDANCE', 'OTHER'] as const;
export type FaceUseContext = (typeof FACE_USE_CONTEXTS)[number];

const CONTEXT_LABEL: Record<FaceUseContext, string> = {
  EVENT_CHECKIN: 'check-in de evento',
  EVENT_KIOSK: 'quiosque de presença',
  SCHEDULE_CHECKIN: 'check-in de escala',
  CELL_ATTENDANCE: 'presença de célula',
  OTHER: 'presença',
};

export interface FaceUseInput {
  tenantId: string;
  memberId: string;
  actor: { id: string };
  context: FaceUseContext;
  contextId?: string | null;
  contextLabel?: string | null;
  score: number;
  /** true quando a pessoa foi escolhida/confirmada à mão (pontuação baixa ou busca por nome). */
  confirmed: boolean;
}

/**
 * Registra o uso do reconhecimento: linha do tempo `FACE_MATCHED` e auditoria.
 * Guarda só contexto e pontuação; nunca a imagem da câmera nem o vetor.
 */
export async function recordFaceUse(tx: Prisma.TransactionClient, audit: AuditService, i: FaceUseInput) {
  const score = Math.round(i.score * 10000) / 10000;
  const where = CONTEXT_LABEL[i.context];
  const meta = { context: i.context, contextId: i.contextId ?? null, contextLabel: i.contextLabel ?? null, score, confirmed: i.confirmed };
  const u = await tx.adminUser.findUnique({ where: { id: i.actor.id }, select: { name: true, email: true } });
  await tx.memberTimelineEvent.create({
    data: {
      tenantId: i.tenantId,
      memberId: i.memberId,
      kind: 'FACE_MATCHED',
      title: `Reconhecido pelo rosto: ${where}`,
      description: [i.contextLabel, i.confirmed ? 'confirmado à mão' : null].filter(Boolean).join(' · ') || null,
      occurredAt: new Date(),
      meta,
      createdById: i.actor.id,
      createdByName: u?.name || u?.email || null,
    },
  });
  await audit.record(
    { tenantId: i.tenantId, actor: i.actor, module: 'members', entityType: 'Member', entityId: i.memberId, action: 'FACE_MATCHED', meta },
    tx,
  );
}
