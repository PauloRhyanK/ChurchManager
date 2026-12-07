import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { WorshipSyncJob, WorshipSyncStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

/**
 * Configuração da sincronização automática. Com `OPENAI_API_KEY` usa a API da OpenAI;
 * senão, com `TRANSCRIBER_URL`, o transcritor próprio (dev local); sem nenhum, fica desligada.
 */
export const WORSHIP_SYNC_CONFIG = Symbol('WORSHIP_SYNC_CONFIG');

export type TranscriberProvider = 'openai' | 'self-hosted';

export interface WorshipSyncConfig {
  provider: TranscriberProvider | null;
  openAiApiKey: string | null;
  transcriberUrl: string | null;
  transcriberToken: string;
}

export function readWorshipSyncConfig(env: Record<string, string | undefined>): WorshipSyncConfig {
  const key = env.OPENAI_API_KEY?.trim() || null;
  const url = env.TRANSCRIBER_URL?.trim() || null;
  const transcriberToken = env.TRANSCRIBER_TOKEN?.trim() ?? '';
  if (key) return { provider: 'openai', openAiApiKey: key, transcriberUrl: null, transcriberToken: '' };
  return { provider: url ? 'self-hosted' : null, openAiApiKey: null, transcriberUrl: url, transcriberToken };
}

/** Áudio-guia mais longo que isso não vai ao transcritor (15 minutos). */
export const MAX_SYNC_AUDIO_SECONDS = 900;

export const ACTIVE_SYNC_STATUSES: WorshipSyncStatus[] = ['QUEUED', 'TRANSCRIBING', 'ALIGNING'];

/** O que o painel vê de um pedido de sincronização (a transcrição fica no servidor). */
export interface SyncJobView {
  id: string;
  status: WorshipSyncStatus;
  error: string | null;
  matchedSlides: number | null;
  totalSlides: number | null;
  createdAt: Date;
  finishedAt: Date | null;
}

const VIEW_SELECT = {
  id: true,
  status: true,
  error: true,
  matchedSlides: true,
  totalSlides: true,
  createdAt: true,
  finishedAt: true,
} as const;

type ViewSource = Pick<WorshipSyncJob, keyof typeof VIEW_SELECT>;

export function toSyncJobView(job: ViewSource): SyncJobView {
  return {
    id: job.id,
    status: job.status,
    error: job.error,
    matchedSlides: job.matchedSlides,
    totalSlides: job.totalSlides,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
  };
}

/** Cultos › Músicas: fila de sincronização automática dos tempos pelo áudio-guia. */
@Injectable()
export class WorshipSyncService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(WORSHIP_SYNC_CONFIG) private readonly config: WorshipSyncConfig,
  ) {}

  enabled(): boolean {
    return this.config.provider !== null;
  }

  private async findSong(tenantId: string, songId: string) {
    const song = await this.prisma.worshipSong.findFirst({
      where: { id: songId, tenantId },
      select: { id: true, audioUrl: true, audioDurationSeconds: true },
    });
    if (!song) throw new NotFoundException('Música não encontrada');
    return song;
  }

  /** Põe a música na fila; se já houver um pedido em andamento, devolve esse. */
  async request(tenantId: string, songId: string): Promise<SyncJobView> {
    const song = await this.findSong(tenantId, songId);
    if (!song.audioUrl) throw new BadRequestException('A música ainda não tem áudio-guia.');
    if ((song.audioDurationSeconds ?? 0) > MAX_SYNC_AUDIO_SECONDS) {
      throw new BadRequestException('Áudio-guia com mais de 15 minutos.');
    }
    if (!this.enabled()) throw new BadRequestException('A sincronização não está configurada neste ambiente.');

    const active = await this.prisma.worshipSyncJob.findFirst({
      // Job ativo de um áudio anterior não serve: o worker o encerra ao ver o áudio trocado.
      where: { tenantId, songId, audioUrl: song.audioUrl, status: { in: ACTIVE_SYNC_STATUSES } },
      orderBy: { createdAt: 'desc' },
      select: VIEW_SELECT,
    });
    if (active) return toSyncJobView(active);

    const job = await this.prisma.worshipSyncJob.create({
      data: { tenantId, songId, audioUrl: song.audioUrl, status: 'QUEUED' },
      select: VIEW_SELECT,
    });
    return toSyncJobView(job);
  }

  /** O pedido mais recente da música, ou `null` se nunca houve. */
  async latest(tenantId: string, songId: string): Promise<SyncJobView | null> {
    await this.findSong(tenantId, songId);
    const job = await this.prisma.worshipSyncJob.findFirst({
      where: { tenantId, songId },
      orderBy: { createdAt: 'desc' },
      select: VIEW_SELECT,
    });
    return job ? toSyncJobView(job) : null;
  }
}
