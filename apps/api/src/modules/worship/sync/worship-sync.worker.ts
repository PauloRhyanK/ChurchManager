import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, type WorshipSyncJob } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { deriveSong, normalizeRows, statusAfterWrite, type WorshipRow } from '../worship-document';
import { applySyncTimes } from './apply-sync';
import { alignLyrics, type TranscriptWord } from './lyrics-aligner';
import { dropUnorderedSyncTimes } from './sync-order';
import {
  AudioTooLargeForTranscription,
  Transcriber,
  TranscriberAuthError,
  TranscriberQuotaExceeded,
  TranscriberTimeout,
  TranscriberUnavailable,
} from './transcriber.client';
import { WorshipSyncService } from './worship-sync.service';

const TICK_MS = 5000;
/** Download do áudio-guia recusado acima disso (60 MB); a OpenAI aceita só até 25 MB. */
const MAX_AUDIO_BYTES = 60 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const MAX_PROMPT = 4000;
const MIN_WORDS = 5;
/** Tentativas de gravar os tempos quando a música é editada ao mesmo tempo. */
const WRITE_ATTEMPTS = 3;

const MSG_AUDIO_CHANGED = 'O áudio da música mudou durante a sincronização.';
const MSG_NO_VOICE = 'O áudio-guia não tem voz suficiente para sincronizar.';
const MSG_UNAVAILABLE = 'O serviço de transcrição está fora do ar. Tente de novo em alguns minutos.';
const MSG_TIMEOUT = 'A transcrição passou de 10 minutos.';
const MSG_AUTH = 'A chave da OpenAI é inválida ou está sem permissão.';
const MSG_QUOTA = 'Limite ou crédito da OpenAI esgotado. Tente de novo mais tarde.';
const MSG_TOO_LARGE = 'Áudio-guia grande demais para a transcrição (máx. 25 MB).';
const MSG_GENERIC = 'Não foi possível sincronizar esta música.';
const MSG_SONG_GONE = 'A música não foi encontrada.';

/** Base pública do armazenamento (R2_PUBLIC_URL), sem barra final; `null` se ausente. */
export function readPublicBaseUrl(env: Record<string, string | undefined>): string | null {
  const base = env.R2_PUBLIC_URL?.trim().replace(/\/+$/, '');
  return base ? base : null;
}

/**
 * O áudio só é baixado do armazenamento público da igreja: mesma origem (protocolo,
 * host e porta) da base, sem usuário/senha na URL e com o caminho dentro do prefixo.
 * Compara a URL já interpretada, não o texto (barra `cdn.x.com.evil.com` e `cdn.x.com@evil`).
 */
export function isStoragePublicUrl(url: string, base: string | null): boolean {
  if (!base) return false;
  let target: URL;
  let root: URL;
  try {
    target = new URL(url);
    root = new URL(base);
  } catch {
    return false;
  }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') return false;
  if (target.username || target.password) return false;
  if (target.origin !== root.origin) return false;
  const prefix = root.pathname.replace(/\/+$/, '');
  return target.pathname.startsWith(`${prefix}/`);
}

/** Falha com mensagem própria para o painel. */
class SyncFailure extends Error {}

const rowsOf = (rows: unknown): WorshipRow[] => (Array.isArray(rows) ? (rows as WorshipRow[]) : []);

/** Transcrição guardada num job anterior: só as palavras bem formadas. */
function storedWords(transcript: unknown): TranscriptWord[] | null {
  if (!Array.isArray(transcript)) return null;
  return transcript.filter(
    (w): w is TranscriptWord =>
      !!w && typeof w.word === 'string' && Number.isFinite(w.start) && Number.isFinite(w.end),
  );
}

/**
 * Cultos › Músicas: processa a fila da sincronização automática, um job por vez no
 * sistema. Baixa o áudio-guia, transcreve, alinha a letra e grava os tempos `SYNC`.
 */
@Injectable()
export class WorshipSyncWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorshipSyncWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sync: WorshipSyncService,
    private readonly transcriber: Transcriber,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.sync.enabled() || process.env.NODE_ENV === 'test') return;
    try {
      await this.resetStuck();
    } catch (err) {
      this.logger.error(`Não foi possível devolver jobs presos à fila: ${(err as Error).message}`);
    }
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Jobs interrompidos (API reiniciada no meio) voltam para a fila. */
  async resetStuck(): Promise<void> {
    const { count } = await this.prisma.worshipSyncJob.updateMany({
      where: { status: { in: ['TRANSCRIBING', 'ALIGNING'] } },
      data: { status: 'QUEUED', startedAt: null },
    });
    if (count) this.logger.warn(`${count} job(s) de sincronização voltaram para a fila.`);
  }

  /** Reivindica o job mais antigo da fila e o processa. Não roda dois ao mesmo tempo. */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const next = await this.prisma.worshipSyncJob.findFirst({
        where: { status: 'QUEUED' },
        orderBy: { createdAt: 'asc' },
      });
      if (!next) return;
      const startedAt = new Date();
      const claim = await this.prisma.worshipSyncJob.updateMany({
        where: { id: next.id, status: 'QUEUED' },
        data: { status: 'TRANSCRIBING', startedAt },
      });
      if (claim.count !== 1) return;
      // Dois pedidos simultâneos podem ter criado dois jobs para a mesma música e o mesmo
      // áudio. Só esses são duplicados: o job de um áudio novo fica na fila (este falha em
      // `process` ao ver o áudio trocado, antes de baixar e transcrever, e o novo vem no
      // próximo tick). Limpeza opcional: se falhar, o job reivindicado segue mesmo assim.
      try {
        await this.prisma.worshipSyncJob.deleteMany({
          where: {
            tenantId: next.tenantId,
            songId: next.songId,
            audioUrl: next.audioUrl,
            status: 'QUEUED',
            id: { not: next.id },
          },
        });
      } catch (err) {
        this.logger.warn(`Não foi possível apagar jobs duplicados da música ${next.songId}: ${(err as Error).message}`);
      }
      // `process` não lança: termina sempre em DONE ou FAILED.
      await this.process({ ...next, status: 'TRANSCRIBING', startedAt });
    } catch (err) {
      this.logger.error(`Falha no ciclo da sincronização: ${(err as Error).message}`, (err as Error).stack);
    } finally {
      this.running = false;
    }
  }

  /** Base pública do armazenamento; trocável nos testes. */
  publicBaseUrl: string | null = readPublicBaseUrl(process.env);
  /** `fetch` do download; trocável nos testes. */
  fetchFn: typeof fetch = fetch;

  /**
   * Baixa o áudio-guia. A URL vem do cadastro da música (pode ter sido enviada pelo
   * painel), então só sai do armazenamento público e sem seguir redirecionamento.
   */
  downloadAudio = async (url: string): Promise<Buffer> => {
    if (!isStoragePublicUrl(url, this.publicBaseUrl)) {
      throw new Error(`Áudio fora do armazenamento público recusado: ${url.slice(0, 200)}`);
    }
    const res = await this.fetchFn(url, { redirect: 'error', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`Download do áudio respondeu HTTP ${res.status}`);
    // O provedor pode aceitar menos que o download (a OpenAI só 25 MB): nem baixa o que ele recusaria.
    const providerMax = this.transcriber.maxAudioBytes;
    const tooLarge = (bytes: number) => {
      if (providerMax !== undefined && bytes > providerMax) throw new AudioTooLargeForTranscription(bytes);
      if (bytes > MAX_AUDIO_BYTES) throw new Error(`Áudio com ${bytes} bytes`);
    };
    tooLarge(Number(res.headers.get('content-length') ?? 0));
    const buffer = Buffer.from(await res.arrayBuffer());
    tooLarge(buffer.length);
    return buffer;
  };

  async process(job: WorshipSyncJob): Promise<void> {
    try {
      const song = await this.readSong(job);
      const { words, durationSeconds } = await this.transcription(job, song);
      if (words.length < MIN_WORDS) throw new SyncFailure(MSG_NO_VOICE);

      await this.prisma.worshipSyncJob.updateMany({
        where: { id: job.id, tenantId: job.tenantId },
        data: { status: 'ALIGNING' },
      });
      const counts = await this.writeTimes(job, words, durationSeconds);

      await this.prisma.worshipSyncJob.updateMany({
        where: { id: job.id, tenantId: job.tenantId },
        data: {
          status: 'DONE',
          error: null,
          transcript: words as unknown as Prisma.InputJsonValue,
          matchedSlides: counts.matched,
          totalSlides: counts.total,
          finishedAt: new Date(),
        },
      });
    } catch (err) {
      await this.fail(job, err);
    }
  }

  /** A música do job; falha se o áudio-guia não é mais o do pedido. */
  private async readSong(job: WorshipSyncJob) {
    const song = await this.prisma.worshipSong.findFirst({
      where: { id: job.songId, tenantId: job.tenantId },
      select: { id: true, rows: true, audioUrl: true, audioDurationSeconds: true, readyAt: true, updatedAt: true },
    });
    if (!song) throw new SyncFailure(MSG_SONG_GONE);
    if (song.audioUrl !== job.audioUrl) throw new SyncFailure(MSG_AUDIO_CHANGED);
    return song;
  }

  /** Reusa a transcrição do último job concluído do mesmo áudio; senão, transcreve. */
  private async transcription(
    job: WorshipSyncJob,
    song: { rows: unknown; audioDurationSeconds: number | null },
  ): Promise<{ words: TranscriptWord[]; durationSeconds: number | null }> {
    const previous = await this.prisma.worshipSyncJob.findFirst({
      where: { tenantId: job.tenantId, songId: job.songId, audioUrl: job.audioUrl, status: 'DONE', id: { not: job.id } },
      orderBy: { finishedAt: 'desc' },
      select: { transcript: true },
    });
    const reused = storedWords(previous?.transcript);
    if (reused?.length) return { words: reused, durationSeconds: song.audioDurationSeconds };

    const audio = await this.downloadAudio(job.audioUrl);
    // A letra vai como prompt: ajuda o Whisper com as palavras do louvor.
    const prompt = rowsOf(song.rows)
      .filter((r) => r.type === 'lyric' && (r.text ?? '').trim())
      .map((r) => (r.text ?? '').trim())
      .join('\n')
      .slice(0, MAX_PROMPT);
    const result = await this.transcriber.transcribe(audio, prompt);
    return {
      words: result.words,
      durationSeconds: result.durationSeconds > 0 ? result.durationSeconds : song.audioDurationSeconds,
    };
  }

  /**
   * Relê a música logo antes de gravar e só grava se ela não mudou desde a leitura
   * (`updatedAt`): um tempo MANUAL marcado durante o job nunca é sobrescrito.
   */
  private async writeTimes(
    job: WorshipSyncJob,
    words: TranscriptWord[],
    durationSeconds: number | null,
  ): Promise<{ matched: number; total: number }> {
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
      const song = await this.readSong(job);
      // Um item por slide, na mesma ordem e quantidade de `deriveSong` (applySyncTimes depende disso).
      const slides = deriveSong(rowsOf(song.rows)).slides;
      const aligned = alignLyrics(
        slides.map((s, index) => ({ index, text: s.lines.join(' ') })),
        words,
        durationSeconds,
      );
      const applied = applySyncTimes(rowsOf(song.rows), aligned.times);
      const rows = normalizeRows(dropUnorderedSyncTimes(applied.rows).rows);
      const { count } = await this.prisma.worshipSong.updateMany({
        where: { id: song.id, tenantId: job.tenantId, updatedAt: song.updatedAt },
        data: { rows: rows as unknown as Prisma.InputJsonValue, ...statusAfterWrite(song, rows) },
      });
      if (count === 1) {
        const final = deriveSong(rows).slides;
        return { matched: final.filter((s) => s.timeSource === 'SYNC').length, total: final.length };
      }
    }
    throw new Error('A música mudou a cada tentativa de gravar os tempos.');
  }

  private async fail(job: WorshipSyncJob, err: unknown): Promise<void> {
    let message = MSG_GENERIC;
    if (err instanceof SyncFailure) message = err.message;
    else if (err instanceof TranscriberUnavailable) message = MSG_UNAVAILABLE;
    else if (err instanceof TranscriberTimeout) message = MSG_TIMEOUT;
    else if (err instanceof TranscriberAuthError) message = MSG_AUTH;
    else if (err instanceof TranscriberQuotaExceeded) message = MSG_QUOTA;
    else if (err instanceof AudioTooLargeForTranscription) message = MSG_TOO_LARGE;
    const detail = err instanceof Error ? err.message : String(err);
    this.logger.warn(`Sincronização ${job.id} (música ${job.songId}) falhou: ${detail}`);
    try {
      await this.prisma.worshipSyncJob.updateMany({
        where: { id: job.id, tenantId: job.tenantId },
        data: { status: 'FAILED', error: message, finishedAt: new Date() },
      });
    } catch (e) {
      this.logger.error(`Não foi possível marcar a sincronização ${job.id} como falha: ${(e as Error).message}`);
    }
  }
}
