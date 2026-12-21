import { Injectable } from '@nestjs/common';
import type { MediaTaskStatus, Prisma } from '@prisma/client';

export type TaskHistoryInput = {
  tenantId: string;
  taskId: string;
  kind: string;
  fromStatus?: MediaTaskStatus | null;
  toStatus?: MediaTaskStatus | null;
  meta?: Record<string, unknown> | null;
  actor: { id: string | null; name: string } | null;
};

/**
 * Histórico da demanda. `record` roda dentro da transação de quem chama e só grava a linha; o que
 * depende de a transação ter fechado (regras da etapa 9) fica para quem a acrescentar aqui.
 */
@Injectable()
export class MediaTaskHistoryService {
  async record(tx: Prisma.TransactionClient, input: TaskHistoryInput): Promise<{ id: string }> {
    const row = await tx.mediaTaskEvent.create({
      data: {
        tenantId: input.tenantId,
        taskId: input.taskId,
        kind: input.kind,
        fromStatus: input.fromStatus ?? null,
        toStatus: input.toStatus ?? null,
        meta: (input.meta ?? undefined) as Prisma.InputJsonValue | undefined,
        actorId: input.actor?.id ?? null,
        actorName: input.actor?.name ?? null,
      },
      select: { id: true },
    });
    return { id: row.id };
  }
}
