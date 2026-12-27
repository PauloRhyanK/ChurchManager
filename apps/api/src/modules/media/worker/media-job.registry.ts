import { Injectable } from '@nestjs/common';
import type { MediaJob } from '@prisma/client';

/** Limite padrão de cada job; o tipo troca ao se registrar. */
export const MEDIA_JOB_TIMEOUT_MS = 120_000;

export type MediaJobHandler = (job: MediaJob) => Promise<void>;

/**
 * Tipos de job da mídia (`tipo → função`). Cada etapa registra os seus no próprio
 * `onModuleInit`, sem editar esta pasta. Handler que lança devolve o job à fila.
 */
@Injectable()
export class MediaJobRegistry {
  private readonly handlers = new Map<string, { handler: MediaJobHandler; timeoutMs: number }>();

  register(type: string, handler: MediaJobHandler, opts?: { timeoutMs?: number }): void {
    if (this.handlers.has(type)) throw new Error(`Tipo de job de mídia registrado duas vezes: ${type}`);
    this.handlers.set(type, { handler, timeoutMs: opts?.timeoutMs ?? MEDIA_JOB_TIMEOUT_MS });
  }

  get(type: string): { handler: MediaJobHandler; timeoutMs: number } | undefined {
    return this.handlers.get(type);
  }
}
