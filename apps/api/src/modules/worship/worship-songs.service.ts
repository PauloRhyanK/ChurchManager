import { ConflictException, Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { Prisma, type WorshipSong } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { CreateSongDto, ListSongsQueryDto, OrganizeSongDto, UpdateSongDto, UploadAudioDto } from './dto/song.dto';
import { organizeLyrics } from './lyrics-organizer';
import { Pending, WorshipRow, normalizeRows, songStatus, statusAfterWrite } from './worship-document';
import { WorshipSyncService } from './sync/worship-sync.service';
import { WorshipYoutubeService, parseYoutubeVideoId } from './worship-youtube.service';

const PENDING_LABEL: Record<Pending, string> = {
  AUDIO: 'enviar o áudio',
  TIMES: 'marcar o tempo de todos os slides, em ordem',
  MOODS: 'escolher o clima de todas as partes',
  CONFIRM: 'confirmar',
};

/** Minúsculas e sem acento: a busca por título não diferencia "luz" de "Lúz". */
const plain = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Para achar trecho de letra: sem acento, sem pontuação e com quebras de linha viradas em espaço. */
export const plainText = (text: string) =>
  plain(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const rowsOf = (song: Pick<WorshipSong, 'rows'>): WorshipRow[] =>
  Array.isArray(song.rows) ? (song.rows as unknown as WorshipRow[]) : [];

const hasTime = (row: WorshipRow) => typeof row.time === 'number' && Number.isFinite(row.time);

/**
 * O tempo `SYNC` é do servidor: só a sincronização o grava. O editor pode salvar uma
 * cópia velha (de antes de uma nova sincronização) ou linhas sem tempo (passos 1 e 2).
 * - Tempo `SYNC` enviado só vale se o mesmo valor (±0,005 s) está guardado como `SYNC`
 *   em alguma linha: o editor move tempos entre linhas (instrução no começo do slide,
 *   linha removida ou juntada, colagem). Valor velho, de antes de uma nova
 *   sincronização, não está mais guardado e é descartado.
 * - Linha sem tempo (ou com `SYNC` descartado) fica com o tempo `SYNC` guardado na
 *   linha de mesmo id, se houver; senão, sem tempo.
 * Tempo `MANUAL` ou `AI` enviado pelo cliente vence, e tempo `MANUAL` guardado não é protegido.
 *
 * Consequência deliberada: os tempos `SYNC` são do servidor. Desfazer no editor a
 * junção dos tempos sincronizados não os apaga ao salvar; para tirar um tempo
 * sincronizado, marque outro à mão (vira `MANUAL`) ou troque o áudio.
 */
const SYNC_TIME_TOLERANCE = 0.005;

function keepSyncedTimes(incoming: WorshipRow[], stored: WorshipRow[]): WorshipRow[] {
  const syncedRows = stored.filter((r) => hasTime(r) && r.timeSource === 'SYNC');
  const synced = new Map(syncedRows.map((r) => [r.id, r]));
  const storedSyncTimes = syncedRows.map((r) => r.time as number);
  const isStoredSyncTime = (t: number) => storedSyncTimes.some((s) => Math.abs(s - t) <= SYNC_TIME_TOLERANCE);
  return incoming.map((row) => {
    const sentSync = hasTime(row) && row.timeSource === 'SYNC';
    if (sentSync && isStoredSyncTime(row.time as number)) return row;
    if (hasTime(row) && !sentSync) return row;
    const kept = synced.get(row.id);
    if (kept) return { ...row, time: kept.time, timeSource: 'SYNC' };
    if (!sentSync) return row;
    const { time: _time, timeSource: _source, ...rest } = row;
    return rest;
  });
}

/** O áudio mudou: os tempos `SYNC` eram do arquivo anterior. `MANUAL` e `AI` ficam. */
function dropSyncedTimes(rows: WorshipRow[]): WorshipRow[] {
  return rows.map((row) => {
    if (row.timeSource !== 'SYNC') return row;
    const { time: _time, timeSource: _source, ...rest } = row;
    return rest;
  });
}

const asJson = (rows: WorshipRow[]) => rows as unknown as Prisma.InputJsonValue;

type SongSummarySource = Omit<WorshipSong, 'rawLyrics'>;

/** Resumo para listas (repertório, roteiro, busca). */
export function toSongSummary(song: SongSummarySource) {
  const computed = songStatus(
    rowsOf(song),
    { url: song.audioUrl, durationSeconds: song.audioDurationSeconds },
    song.readyAt,
  );
  return {
    id: song.id,
    title: song.title,
    artist: song.artist,
    musicalKey: song.musicalKey,
    bpm: song.bpm,
    timeSignature: song.timeSignature,
    holyricsId: song.holyricsId,
    status: computed.status,
    pending: computed.pending,
    slideCount: computed.slideCount,
    audio: song.audioUrl
      ? {
          url: song.audioUrl,
          fileName: song.audioFileName,
          durationSeconds: song.audioDurationSeconds,
          sizeBytes: song.audioSizeBytes,
        }
      : null,
    readyAt: song.readyAt,
    updatedAt: song.updatedAt,
  };
}

export function toSongResponse(song: WorshipSong) {
  return {
    ...toSongSummary(song),
    rawLyrics: song.rawLyrics,
    rows: rowsOf(song),
    referenceYoutubeId: song.referenceYoutubeId,
    createdAt: song.createdAt,
  };
}

@Injectable()
export class WorshipSongsService {
  private readonly logger = new Logger(WorshipSongsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly youtube: WorshipYoutubeService,
    private readonly sync: WorshipSyncService,
  ) {}

  async list(tenantId: string, query: ListSongsQueryDto) {
    const songs = (await this.prisma.worshipSong.findMany({
      where: { tenantId },
      orderBy: { title: 'asc' },
      omit: { rawLyrics: true },
    })) as SongSummarySource[];
    const all = songs.map(toSongSummary);
    const ready = all.filter((s) => s.status === 'READY').length;
    const q = plain(query.q ?? '');
    const statusOk = (s: { status: string }) =>
      !query.status || (query.status === 'READY') === (s.status === 'READY');
    let items: Array<(typeof all)[number] & { matchedBy?: 'title' | 'lyrics' }>;
    if (!q) {
      items = all.filter(statusOk);
    } else {
      const byTitle = all.filter((s) => statusOk(s) && plain(s.title).includes(q));
      const titleIds = new Set(byTitle.map((s) => s.id));
      // A letra é aditiva e vem depois: só lê o texto do que não casou pelo título.
      const rest = all.filter((s) => statusOk(s) && !titleIds.has(s.id));
      const needle = plainText(query.q ?? '');
      let byLyrics: typeof rest = [];
      if (needle && rest.length) {
        const lyrics = (await this.prisma.worshipSong.findMany({
          where: { tenantId, id: { in: rest.map((s) => s.id) } },
          select: { id: true, rawLyrics: true },
        })) as Array<{ id: string; rawLyrics: string }>;
        const hit = new Set(lyrics.filter((l) => plainText(l.rawLyrics).includes(needle)).map((l) => l.id));
        byLyrics = rest.filter((s) => hit.has(s.id));
      }
      items = [
        ...byTitle.map((s) => ({ ...s, matchedBy: 'title' as const })),
        ...byLyrics.map((s) => ({ ...s, matchedBy: 'lyrics' as const })),
      ];
    }
    return { items, counts: { all: all.length, ready, pending: all.length - ready } };
  }

  private async find(tenantId: string, id: string): Promise<WorshipSong> {
    const song = await this.prisma.worshipSong.findFirst({ where: { id, tenantId } });
    if (!song) throw new NotFoundException('Música não encontrada');
    return song;
  }

  async get(tenantId: string, id: string) {
    return toSongResponse(await this.find(tenantId, id));
  }

  private async lyricFormatOptions(tenantId: string) {
    const settings = await this.prisma.worshipSettings.findUnique({ where: { tenantId } });
    return { maxC: settings?.lyricMaxChars ?? 28, maxLines: settings?.lyricMaxLines ?? 3 };
  }

  async create(tenantId: string, dto: CreateSongDto) {
    const rawLyrics = dto.rawLyrics ?? '';
    const rows = dto.organize ? normalizeRows(organizeLyrics(rawLyrics, await this.lyricFormatOptions(tenantId))) : [];
    const audio = dto.audio
      ? {
          audioUrl: dto.audio.url,
          audioFileName: (dto.audio.fileName ?? 'audio.mp3').slice(0, 255),
          audioDurationSeconds: dto.audio.durationSeconds ?? null,
          audioSizeBytes: dto.audio.sizeBytes ?? null,
        }
      : {
          audioUrl: null,
          audioFileName: null,
          audioDurationSeconds: null,
          audioSizeBytes: null,
        };
    const { status } = songStatus(rows, { url: audio.audioUrl, durationSeconds: audio.audioDurationSeconds }, null);
    const song = await this.prisma.worshipSong.create({
      data: {
        tenantId,
        title: dto.title.trim(),
        rawLyrics,
        rows: asJson(rows),
        status,
        ...audio,
      },
    });
    // Música nova com áudio-guia já entra na fila da sincronização automática.
    if (song.audioUrl && this.sync.enabled()) {
      try {
        await this.sync.request(tenantId, song.id);
      } catch (err) {
        this.logger.warn(`Sincronização automática não enfileirada para ${song.id}: ${(err as Error).message}`);
      }
    }
    return toSongResponse(song);
  }

  /** Toda escrita recalcula a situação (ver `statusAfterWrite`). */
  private computed(song: Pick<WorshipSong, 'audioUrl' | 'audioDurationSeconds' | 'readyAt'>, rows: WorshipRow[]) {
    return statusAfterWrite(song, rows);
  }

  async update(tenantId: string, id: string, dto: UpdateSongDto) {
    const song = await this.find(tenantId, id);
    const rows = dto.rows ? normalizeRows(keepSyncedTimes(dto.rows as WorshipRow[], rowsOf(song))) : rowsOf(song);
    const data: Prisma.WorshipSongUpdateInput = { ...this.computed(song, rows) };
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.artist !== undefined) data.artist = dto.artist;
    if (dto.musicalKey !== undefined) data.musicalKey = dto.musicalKey;
    if (dto.bpm !== undefined) data.bpm = dto.bpm;
    if (dto.timeSignature !== undefined) data.timeSignature = dto.timeSignature;
    if (dto.holyricsId !== undefined) data.holyricsId = dto.holyricsId;
    if (dto.rows) data.rows = asJson(rows);
    return toSongResponse(await this.prisma.worshipSong.update({ where: { id: song.id }, data }));
  }

  /** Refaz a organização a partir da letra colada. Apaga ajustes e tempos. */
  async organize(tenantId: string, id: string, dto: OrganizeSongDto) {
    const song = await this.find(tenantId, id);
    const rawLyrics = dto.rawLyrics ?? song.rawLyrics;
    const rows = normalizeRows(organizeLyrics(rawLyrics, await this.lyricFormatOptions(tenantId)));
    const updated = await this.prisma.worshipSong.update({
      where: { id: song.id },
      data: { rawLyrics, rows: asJson(rows), ...this.computed({ ...song, readyAt: null }, rows) },
    });
    return toSongResponse(updated);
  }

  async setAudio(tenantId: string, id: string, file: { buffer?: Buffer; originalname?: string } | undefined, dto: UploadAudioDto) {
    const song = await this.find(tenantId, id);
    const uploaded = await this.storage.uploadAudio(file?.buffer, `tenants/${tenantId}/worship/audio`);
    const audio = {
      audioUrl: uploaded.url,
      audioFileName: (dto.fileName ?? file?.originalname ?? 'audio').slice(0, 255),
      audioDurationSeconds: dto.durationSeconds ?? null,
      audioSizeBytes: uploaded.sizeBytes,
    };
    return this.replaceAudio(tenantId, song, audio);
  }

  async setYoutubeAudio(tenantId: string, id: string, urlOrId: string) {
    const song = await this.find(tenantId, id);
    const imported = await this.youtube.import(tenantId, urlOrId);
    const audio = {
      audioUrl: imported.audio.url,
      audioFileName: imported.audio.fileName.slice(0, 255),
      audioDurationSeconds: imported.audio.durationSeconds,
      audioSizeBytes: imported.audio.sizeBytes,
    };
    return this.replaceAudio(tenantId, song, audio);
  }

  /**
   * Troca o áudio-guia. Os tempos foram marcados contra o arquivo anterior: a música volta a
   * "Falta conferir", e os tempos `SYNC` (do áudio anterior) saem; `MANUAL` e `AI` ficam.
   * Com a sincronização ligada, já pede uma nova (melhor esforço, como em `create`).
   */
  private async replaceAudio(
    tenantId: string,
    song: WorshipSong,
    audio: Pick<WorshipSong, 'audioUrl' | 'audioFileName' | 'audioDurationSeconds' | 'audioSizeBytes'>,
  ) {
    const current = rowsOf(song);
    const rows = dropSyncedTimes(current);
    const changed = rows.some((row, i) => row !== current[i]);
    const updated = await this.prisma.worshipSong.update({
      where: { id: song.id },
      data: {
        ...audio,
        ...this.computed({ ...song, ...audio, readyAt: null }, rows),
        ...(changed ? { rows: asJson(rows) } : {}),
      },
    });
    await this.storage.deleteFileByPublicUrl(song.audioUrl);
    if (this.sync.enabled()) {
      try {
        await this.sync.request(tenantId, song.id);
      } catch (err) {
        this.logger.warn(`Sincronização automática não enfileirada para ${song.id}: ${(err as Error).message}`);
      }
    }
    return toSongResponse(updated);
  }

  async removeAudio(tenantId: string, id: string) {
    const song = await this.find(tenantId, id);
    const audio = { audioUrl: null, audioFileName: null, audioDurationSeconds: null, audioSizeBytes: null };
    // Os tempos SYNC eram do áudio apagado; MANUAL e AI ficam.
    const rows = normalizeRows(dropSyncedTimes(rowsOf(song)));
    const updated = await this.prisma.worshipSong.update({
      where: { id: song.id },
      data: { ...audio, rows: asJson(rows), ...this.computed({ ...song, ...audio }, rows) },
    });
    await this.storage.deleteFileByPublicUrl(song.audioUrl);
    return toSongResponse(updated);
  }

  /**
   * O vídeo do YouTube que serve só de referência ao marcar os tempos. Guarda
   * apenas o ID: nada é baixado, e o áudio-guia e a situação ficam como estão.
   */
  async setReferenceYoutube(tenantId: string, id: string, urlOrId: string) {
    const song = await this.find(tenantId, id);
    const referenceYoutubeId = parseYoutubeVideoId(urlOrId);
    if (!referenceYoutubeId) {
      throw new BadRequestException('Link do YouTube inválido. Cole o link de um vídeo.');
    }
    const updated = await this.prisma.worshipSong.update({ where: { id: song.id }, data: { referenceYoutubeId } });
    return toSongResponse(updated);
  }

  async removeReferenceYoutube(tenantId: string, id: string) {
    const song = await this.find(tenantId, id);
    const updated = await this.prisma.worshipSong.update({
      where: { id: song.id },
      data: { referenceYoutubeId: null },
    });
    return toSongResponse(updated);
  }

  async markReady(tenantId: string, id: string) {
    const song = await this.find(tenantId, id);
    const rows = rowsOf(song);
    const current = songStatus(rows, { url: song.audioUrl, durationSeconds: song.audioDurationSeconds }, null);
    if (current.status === 'DRAFT') {
      throw new BadRequestException('A música ainda não tem a letra organizada.');
    }
    const missing = current.pending.filter((p) => p !== 'CONFIRM');
    if (missing.length) {
      throw new BadRequestException(`Ainda falta: ${missing.map((p) => PENDING_LABEL[p]).join('; ')}.`);
    }
    const updated = await this.prisma.worshipSong.update({
      where: { id: song.id },
      data: { status: 'READY', readyAt: new Date() },
    });
    return toSongResponse(updated);
  }

  async unmarkReady(tenantId: string, id: string) {
    const song = await this.find(tenantId, id);
    const updated = await this.prisma.worshipSong.update({
      where: { id: song.id },
      data: this.computed({ ...song, readyAt: null }, rowsOf(song)),
    });
    return toSongResponse(updated);
  }

  async remove(tenantId: string, id: string) {
    const song = await this.find(tenantId, id);
    const inServices = await this.prisma.worshipServiceSong.count({ where: { songId: song.id } });
    if (inServices > 0) {
      throw new ConflictException('Esta música está em um roteiro. Tire-a do roteiro antes de apagar.');
    }
    await this.prisma.worshipSong.delete({ where: { id: song.id } });
    await this.storage.deleteFileByPublicUrl(song.audioUrl);
    return { success: true };
  }
}
