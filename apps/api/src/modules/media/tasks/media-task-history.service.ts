import { Injectable } from '@nestjs/common';
import type { MediaTaskStatus, Prisma } from '@prisma/client';
import { MediaRulesService } from '../rules/media-rules.service';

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
 * Histórico da demanda. `record` roda dentro da transação de quem chama e só grava a linha. As regras
 * automáticas são avisadas sem espera e fora da transação: nada delas atrasa nem derruba a ação da pessoa.
 */
@Injectable()
export class MediaTaskHistoryService {
  constructor(private readonly rules: MediaRulesService) {}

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
    void this.rules.onTaskEvent({
      id: row.id,
      tenantId: input.tenantId,
      taskId: input.taskId,
      kind: input.kind,
      fromStatus: input.fromStatus ?? null,
      toStatus: input.toStatus ?? null,
      meta: input.meta,
    });
    return { id: row.id };
  }
}
