import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

/** Tamanho da coluna `media_jobs.type`. */
const MAX_TYPE_LENGTH = 32;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Põe jobs na fila da mídia e resume a fila de uma igreja. */
@Injectable()
export class MediaJobsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Com `tx`, o job nasce na mesma transação de quem chama. */
  async enqueue(
    input: { tenantId: string; type: string; payload?: unknown; assetId?: string; runAfter?: Date },
    tx?: Prisma.TransactionClient,
  ): Promise<{ id: string }> {
    if (input.type.length > MAX_TYPE_LENGTH) {
      throw new Error(`Tipo de job de mídia com mais de ${MAX_TYPE_LENGTH} caracteres: ${input.type}`);
    }
    const client = tx ?? this.prisma;
    return client.mediaJob.create({
      data: {
        tenantId: input.tenantId,
        type: input.type,
        payload: input.payload === undefined ? undefined : (input.payload as Prisma.InputJsonValue),
        assetId: input.assetId,
        runAfter: input.runAfter,
      },
      select: { id: true },
    });
  }

  /** Tira da fila um job que ainda não começou. `false`: ele já começou, terminou ou não existe. */
  async cancel(id: string, tx?: Prisma.TransactionClient): Promise<boolean> {
    const { count } = await (tx ?? this.prisma).mediaJob.deleteMany({ where: { id, status: 'QUEUED' } });
    return count === 1;
  }

  /** Vários de uma vez, sem arquivo. Com `tx`, nascem todos na transação de quem chama. */
  async enqueueMany(
    inputs: { tenantId: string; type: string; payload?: unknown; runAfter?: Date }[],
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    if (inputs.length === 0) return;
    await (tx ?? this.prisma).mediaJob.createMany({
      data: inputs.map((i) => ({ tenantId: i.tenantId, type: i.type, payload: i.payload as Prisma.InputJsonValue, runAfter: i.runAfter })),
    });
  }

  async summary(
    tenantId: string,
  ): Promise<{ queued: number; running: number; failedLast24h: number; oldestQueuedAt: Date | null }> {
    const since = new Date(Date.now() - DAY_MS);
    const [queued, running, failedLast24h, oldest] = await Promise.all([
      this.prisma.mediaJob.count({ where: { tenantId, status: 'QUEUED' } }),
      this.prisma.mediaJob.count({ where: { tenantId, status: 'RUNNING' } }),
      this.prisma.mediaJob.count({ where: { tenantId, status: 'FAILED', finishedAt: { gte: since } } }),
      this.prisma.mediaJob.findFirst({
        where: { tenantId, status: 'QUEUED' },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
    ]);
    return { queued, running, failedLast24h, oldestQueuedAt: oldest?.createdAt ?? null };
  }
}
