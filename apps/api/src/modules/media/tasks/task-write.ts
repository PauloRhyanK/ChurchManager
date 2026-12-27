import type { MediaTask, Prisma } from '@prisma/client';
import type { AuditActor, AuditService } from '../../audit/audit.service';

/** Segura a linha da demanda até o fim da transação: limites e avisos são conferidos um por vez. */
export async function lockTask(tx: Prisma.TransactionClient, taskId: string): Promise<void> {
  await tx.$executeRaw`SELECT 1 FROM media_tasks WHERE id = ${taskId}::uuid FOR UPDATE`;
}

/** Auditoria da demanda, na transação da alteração. */
export function auditTask(
  audit: AuditService,
  tx: Prisma.TransactionClient,
  task: Pick<MediaTask, 'id' | 'tenantId'>,
  actor: AuditActor | null,
  action: string,
  change: { before?: unknown; after?: unknown; meta?: unknown },
): Promise<void> {
  return audit.record(
    { tenantId: task.tenantId, actor, module: 'media', entityType: 'MediaTask', entityId: task.id, action, ...change },
    tx,
  );
}

/** Mudança no conteúdo da demanda (checklist, materiais, conversa): só auditoria, sem histórico. */
export function auditPart(
  audit: AuditService,
  tx: Prisma.TransactionClient,
  task: Pick<MediaTask, 'id' | 'tenantId'>,
  userId: string,
  meta: { part: 'checklist' | 'assets' | 'comments'; op: 'add' | 'update' | 'remove'; itemId: string | string[] },
): Promise<void> {
  return auditTask(audit, tx, task, { id: userId }, 'UPDATE', { meta });
}
