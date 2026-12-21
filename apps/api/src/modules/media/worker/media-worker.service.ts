import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { MediaJob } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { MEDIA_JOB_TIMEOUT_MS, MediaJobRegistry } from './media-job.registry';
import { MediaRoutineRegistry } from './media-routine.registry';

export { MEDIA_JOB_TIMEOUT_MS };
export const MEDIA_WORKER_TICK_MS = 2000;
/** Espera antes da 2ª e da 3ª tentativa. */
export const MEDIA_JOB_RETRY_DELAYS_MS = [60_000, 300_000];
export const MEDIA_JOB_MAX_ATTEMPTS = 3;
export const MEDIA_PROCESSING_FAILED_MESSAGE = 'Não foi possível processar o arquivo.';

/** Tamanho da coluna `media_jobs.error`. */
const MAX_ERROR_LENGTH = 500;
const DEFAULT_CONCURRENCY = 2;

/** `MEDIA_WORKER_CONCURRENCY`: padrão 2, mínimo 1. */
export function readWorkerConcurrency(env: Record<string, string | undefined>): number {
  const n = Number.parseInt(env.MEDIA_WORKER_CONCURRENCY ?? '', 10);
  return Number.isFinite(n) ? Math.max(1, n) : DEFAULT_CONCURRENCY;
}

/** O worker roda dentro da API (dev e qa) quando `MEDIA_WORKER_INLINE=true`. */
export function isInlineWorker(env: Record<string, string | undefined>): boolean {
  return env.MEDIA_WORKER_INLINE === 'true';
}

class MediaJobTimeout extends Error {}

/** Rejeita se `work` não terminar em `ms`. O trabalho atrasado não é cancelado (ver `abandon`). */
function withTimeout(work: Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new MediaJobTimeout(`O job passou do tempo limite de ${ms} ms.`)), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/**
 * Fila da mídia: a cada ciclo reivindica jobs até encher as vagas (sem esperar por eles)
 * e roda as rotinas vencidas. Mesmo padrão do `WorshipSyncWorker`: `findFirst` do mais
 * antigo e reivindicação com `updateMany` condicionado à situação.
 */
@Injectable()
export class MediaWorkerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MediaWorkerService.name);
  private timer: NodeJS.Timeout | null = null;
  private started = false;
  private ticking = false;
  /** Jobs em andamento neste processo (até o resultado ser gravado), por id. */
  private readonly running = new Map<string, Promise<void>>();
  /**
   * Handlers que estouraram o tempo e ainda rodam, por id do job. Continuam ocupando
   * vaga (CPU e memória) e o job não é reivindicado de novo até eles terminarem.
   */
  private readonly abandoned = new Map<string, Promise<void>>();
  /** Última execução de cada rotina (ms). */
  private readonly routineLastRun = new Map<string, number>();

  /** Relógio; trocável nos testes. */
  now: () => Date = () => new Date();
  /** Jobs ao mesmo tempo; trocável nos testes. */
  concurrency = readWorkerConcurrency(process.env);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: MediaJobRegistry,
    private readonly routines: MediaRoutineRegistry,
  ) {}

  /** Depois de todos os `onModuleInit`, quando os handlers já foram registrados. */
  async onApplicationBootstrap(): Promise<void> {
    if (!isInlineWorker(process.env) || process.env.NODE_ENV === 'test') return;
    await this.start();
  }

  onModuleDestroy(): void {
    this.stop();
  }

  /** Devolve à fila o que ficou preso e liga o intervalo. Chamar de novo não faz nada. */
  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    try {
      await this.resetStuck();
    } catch (err) {
      this.logger.error(`Não foi possível devolver jobs de mídia presos à fila: ${(err as Error).message}`);
    }
    if (!this.started) return; // `stop()` durante o `resetStuck`.
    this.timer = setInterval(() => void this.tick(), MEDIA_WORKER_TICK_MS);
    this.logger.log(`Worker de mídia ligado (${this.concurrency} job(s) ao mesmo tempo).`);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.started = false;
  }

  /** Jobs interrompidos (processo reiniciado no meio) voltam para a fila; na 3ª tentativa, falham. */
  async resetStuck(): Promise<void> {
    const exhausted = await this.prisma.mediaJob.findMany({
      where: { status: 'RUNNING', attempts: { gte: MEDIA_JOB_MAX_ATTEMPTS } },
    });
    for (const job of exhausted) {
      await this.failForGood(job, 'O processamento foi interrompido na última tentativa.');
    }
    const { count } = await this.prisma.mediaJob.updateMany({
      where: { status: 'RUNNING', attempts: { lt: MEDIA_JOB_MAX_ATTEMPTS } },
      data: { status: 'QUEUED', startedAt: null },
    });
    if (count) this.logger.warn(`${count} job(s) de mídia voltaram para a fila.`);
  }

  /** Preenche as vagas livres (sem esperar os jobs) e roda as rotinas vencidas, uma por vez. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.fillSlots();
      await this.runDueRoutines();
    } catch (err) {
      this.logger.error(`Falha no ciclo do worker de mídia: ${(err as Error).message}`, (err as Error).stack);
    } finally {
      this.ticking = false;
    }
  }

  /** Resolve quando nenhum job deste processo espera o resultado ser gravado (não espera handler abandonado). */
  async idle(): Promise<void> {
    while (this.running.size) {
      await Promise.allSettled([...this.running.values()]);
    }
  }

  private async fillSlots(): Promise<void> {
    while (this.busySlots() < this.concurrency) {
      const job = await this.claim();
      if (!job) return;
      const run = this.run(job).finally(() => this.running.delete(job.id));
      this.running.set(job.id, run);
    }
  }

  /** Vagas ocupadas: jobs em curso mais handlers abandonados (sem contar o mesmo job duas vezes). */
  private busySlots(): number {
    return new Set([...this.running.keys(), ...this.abandoned.keys()]).size;
  }

  /** O job mais antigo que já pode rodar; `null` se não há ou se outro processo levou. */
  private async claim(): Promise<MediaJob | null> {
    const now = this.now();
    const stillRunning = [...this.abandoned.keys()];
    const next = await this.prisma.mediaJob.findFirst({
      where: {
        status: 'QUEUED',
        runAfter: { lte: now },
        ...(stillRunning.length ? { id: { notIn: stillRunning } } : {}),
      },
      orderBy: [{ runAfter: 'asc' }, { createdAt: 'asc' }],
    });
    if (!next) return null;
    const claim = await this.prisma.mediaJob.updateMany({
      where: { id: next.id, status: 'QUEUED' },
      data: { status: 'RUNNING', startedAt: now, attempts: { increment: 1 } },
    });
    if (claim.count !== 1) return null;
    return { ...next, status: 'RUNNING', startedAt: now, attempts: next.attempts + 1 };
  }

  /** Roda o handler do tipo; não lança. */
  private async run(job: MediaJob): Promise<void> {
    try {
      const entry = this.jobs.get(job.type);
      if (!entry) throw new Error(`Tipo de job de mídia sem processador: ${job.type}`);
      const work = Promise.resolve().then(() => entry.handler(job));
      try {
        await withTimeout(work, entry.timeoutMs);
      } catch (err) {
        if (err instanceof MediaJobTimeout) this.abandon(job, work);
        throw err;
      }
      await this.prisma.mediaJob.updateMany({
        where: { id: job.id, status: 'RUNNING' },
        data: { status: 'DONE', error: null, finishedAt: this.now() },
      });
    } catch (err) {
      try {
        await this.fail(job, err);
      } catch (e) {
        this.logger.error(`Não foi possível registrar a falha do job de mídia ${job.id}: ${(e as Error).message}`);
      }
    }
  }

  /**
   * O handler que estourou o tempo segue ocupando a vaga até terminar de verdade. O
   * término atrasado só vai para o log: o resultado do job já foi gravado no estouro.
   */
  private abandon(job: MediaJob, work: Promise<void>): void {
    this.logger.warn(`Job de mídia ${job.id} (${job.type}) passou do tempo; o processamento segue ocupando a vaga até terminar.`);
    const tracked = work
      .then(
        () => this.logger.warn(`Job de mídia ${job.id} (${job.type}) terminou depois do tempo limite; resultado descartado.`),
        (err: unknown) =>
          this.logger.warn(
            `Job de mídia ${job.id} (${job.type}) falhou depois do tempo limite: ${err instanceof Error ? err.message : String(err)}`,
          ),
      )
      .finally(() => this.abandoned.delete(job.id));
    this.abandoned.set(job.id, tracked);
  }

  private async fail(job: MediaJob, err: unknown): Promise<void> {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR_LENGTH);
    this.logger.warn(`Job de mídia ${job.id} (${job.type}) falhou na tentativa ${job.attempts}: ${message}`);
    if (job.attempts >= MEDIA_JOB_MAX_ATTEMPTS) {
      await this.failForGood(job, message);
      return;
    }
    const delay = MEDIA_JOB_RETRY_DELAYS_MS[job.attempts - 1] ?? MEDIA_JOB_RETRY_DELAYS_MS[MEDIA_JOB_RETRY_DELAYS_MS.length - 1];
    await this.prisma.mediaJob.updateMany({
      where: { id: job.id, status: 'RUNNING' },
      data: { status: 'QUEUED', startedAt: null, runAfter: new Date(this.now().getTime() + delay), error: message },
    });
  }

  /** Job `FAILED`; o arquivo só vira `FAILED` se ainda está em `PROCESSING` (uma foto ativa fica como está). */
  private async failForGood(job: MediaJob, message: string): Promise<void> {
    await this.prisma.mediaJob.updateMany({
      where: { id: job.id, status: 'RUNNING' },
      data: { status: 'FAILED', error: message.slice(0, MAX_ERROR_LENGTH), finishedAt: this.now() },
    });
    if (job.assetId) {
      await this.prisma.mediaAsset.updateMany({
        where: { id: job.assetId, status: 'PROCESSING' },
        data: { status: 'FAILED', processingError: MEDIA_PROCESSING_FAILED_MESSAGE },
      });
    }
  }

  private async runDueRoutines(): Promise<void> {
    for (const routine of this.routines.list()) {
      const now = this.now().getTime();
      const last = this.routineLastRun.get(routine.name);
      if (last !== undefined && now - last < routine.everyMinutes * 60_000) continue;
      this.routineLastRun.set(routine.name, now);
      try {
        await routine.fn();
      } catch (err) {
        this.logger.error(`Rotina de mídia ${routine.name} falhou: ${(err as Error).message}`, (err as Error).stack);
      }
    }
  }
}
