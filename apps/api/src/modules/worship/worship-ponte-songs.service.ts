import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type WorshipSong } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PonteCreateSongDto, PonteLyricsDto, PonteUpdateSongDto } from './dto/ponte-lyrics.dto';
import { organizeLyrics, organizeParts } from './lyrics-organizer';
import { LyricsFormat, ponteLyrics } from './ponte-lyrics';
import { PART_KIND_LABEL, WorshipRow, normalizeRows, songStatus } from './worship-document';
import { toSongSummary } from './worship-songs.service';

const rowsOf = (song: Pick<WorshipSong, 'rows'>): WorshipRow[] =>
  Array.isArray(song.rows) ? (song.rows as unknown as WorshipRow[]) : [];
const asJson = (rows: WorshipRow[]) => rows as unknown as Prisma.InputJsonValue;
const plain = (text: string) =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const LIST_LIMIT = 30;

/**
 * Letras e slides para o editor da Ponte do Culto. O ChurchManager é a fonte:
 * as partes e os slides saem sempre do mesmo organizador e do padrão de slide
 * da igreja (Configurações › Louvor), dos dois lados.
 */
@Injectable()
export class WorshipPonteSongsService {
  constructor(private readonly prisma: PrismaService) {}

  private async format(tenantId: string): Promise<LyricsFormat> {
    const settings = await this.prisma.worshipSettings.findUnique({ where: { tenantId } });
    return { maxChars: settings?.lyricMaxChars ?? 28, maxLines: settings?.lyricMaxLines ?? 3 };
  }

  private async rowsFrom(tenantId: string, dto: PonteLyricsDto) {
    const hasText = typeof dto.text === 'string';
    const hasParts = Array.isArray(dto.parts);
    if (hasText === hasParts) throw new BadRequestException('Mande a letra em texto ou em partes (um dos dois)');
    const format = await this.format(tenantId);
    const options = { maxC: format.maxChars, maxLines: format.maxLines };
    const rows = normalizeRows(hasText ? organizeLyrics(dto.text ?? '', options) : organizeParts(dto.parts ?? [], options));
    if (!rows.some((r) => r.type === 'lyric' && (r.text ?? '').trim())) throw new BadRequestException('A letra está vazia');
    const rawLyrics = hasText
      ? (dto.text ?? '')
      : (dto.parts ?? []).map((p) => [PART_KIND_LABEL[p.kind], ...p.lines].join('\n')).join('\n\n');
    return { rows, format, rawLyrics };
  }

  private async find(tenantId: string, id: string) {
    const song = await this.prisma.worshipSong.findFirst({ where: { id, tenantId } });
    if (!song) throw new NotFoundException('Música não encontrada');
    return song;
  }

  private response(song: WorshipSong, format: LyricsFormat) {
    const rows = rowsOf(song);
    const summary = toSongSummary(song);
    return {
      id: song.id,
      title: song.title,
      artist: song.artist,
      musicalKey: song.musicalKey,
      holyricsId: song.holyricsId,
      status: summary.status,
      updatedAt: song.updatedAt,
      hasTimes: rows.some((r) => typeof r.time === 'number'),
      ...ponteLyrics(rows, format),
    };
  }

  async list(tenantId: string, q = '') {
    const songs = (await this.prisma.worshipSong.findMany({
      where: { tenantId },
      orderBy: { title: 'asc' },
      omit: { rawLyrics: true },
    })) as Omit<WorshipSong, 'rawLyrics'>[];
    const wanted = plain(q);
    const items = songs
      .filter((s) => !wanted || plain(s.title).includes(wanted) || plain(s.artist ?? '').includes(wanted))
      .slice(0, LIST_LIMIT)
      .map((s) => {
        const summary = toSongSummary(s);
        return {
          id: s.id,
          title: s.title,
          artist: s.artist,
          holyricsId: s.holyricsId,
          status: summary.status,
          slideCount: summary.slideCount,
          updatedAt: s.updatedAt,
        };
      });
    return { items };
  }

  async get(tenantId: string, id: string) {
    return this.response(await this.find(tenantId, id), await this.format(tenantId));
  }

  /** Só calcula: partes, slides e texto do Holyrics. Não grava nada. */
  async preview(tenantId: string, dto: PonteLyricsDto) {
    const { rows, format } = await this.rowsFrom(tenantId, dto);
    return ponteLyrics(rows, format);
  }

  async create(tenantId: string, dto: PonteCreateSongDto) {
    const { rows, format, rawLyrics } = await this.rowsFrom(tenantId, dto);
    const { status } = songStatus(rows, { url: null, durationSeconds: null }, null);
    const song = await this.prisma.worshipSong.create({
      data: {
        tenantId,
        title: dto.title.trim(),
        artist: dto.artist ?? null,
        holyricsId: dto.holyricsId ?? null,
        rawLyrics,
        rows: asJson(rows),
        status,
      },
    });
    return this.response(song, format);
  }

  /**
   * Troca a letra. Se a música já tem tempos marcados, eles se perdem: sem
   * `confirmed`, responde 409 e não grava. A música deixa de estar pronta.
   */
  async update(tenantId: string, id: string, dto: PonteUpdateSongDto) {
    const song = await this.find(tenantId, id);
    const { rows, format, rawLyrics } = await this.rowsFrom(tenantId, dto);
    if (rowsOf(song).some((r) => typeof r.time === 'number') && dto.confirmed !== true) {
      throw new ConflictException('Esta música já tem os tempos marcados no ChurchManager: trocar a letra apaga os tempos. Confirme para continuar.');
    }
    const { status } = songStatus(rows, { url: song.audioUrl, durationSeconds: song.audioDurationSeconds }, null);
    const data: Prisma.WorshipSongUpdateInput = { rows: asJson(rows), rawLyrics, status, readyAt: null };
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.artist !== undefined) data.artist = dto.artist;
    if (dto.holyricsId !== undefined) data.holyricsId = dto.holyricsId;
    return this.response(await this.prisma.worshipSong.update({ where: { id: song.id }, data }), format);
  }
}
