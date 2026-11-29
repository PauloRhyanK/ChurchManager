import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, ConflictException, NotFoundException, ValidationPipe } from '@nestjs/common';
import type { Type } from '@nestjs/common';
import { VALIDATION_PIPE_OPTIONS } from '../../validation-options';
import { PonteCreateSongDto, PonteLyricsDto, PonteUpdateSongDto } from './dto/ponte-lyrics.dto';
import { organizeLyrics, organizeParts } from './lyrics-organizer';
import { lyricsParts, ponteLyrics } from './ponte-lyrics';
import { deriveSong, normalizeRows, type WorshipRow } from './worship-document';
import { WorshipPonteSongsService } from './worship-ponte-songs.service';

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SONG_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const PARTS = [
  { kind: 'VERSE' as const, lines: ['Antes do sol nascer eu já te buscava', 'Na madrugada fria', '', '//Vocal: só voz', 'Teu amor me alcançou'] },
  { kind: 'CHORUS' as const, lines: ['És a luz da manhã', 'És o meu cantar'] },
  { kind: 'ENDING' as const, name: 'Tag', lines: ['Aleluia'] },
];

test('organizeParts respeita tipo, nome, troca de slide forçada e recados', () => {
  const rows = normalizeRows(organizeParts(PARTS, { maxC: 28, maxLines: 3 }));
  const { parts, slides } = deriveSong(rows);
  assert.deepEqual(parts.map((p) => [p.kind, p.name]), [['VERSE', 'Verso 1'], ['CHORUS', 'Refrão'], ['ENDING', 'Tag']]);
  // Linha longa quebrada no padrão (28), e a linha vazia força slide novo com o recado.
  assert.ok(slides[0].lines.every((l) => l.length <= 28));
  const comRecado = slides.find((s) => s.cues.length);
  assert.deepEqual(comRecado?.cues, [{ target: 'VOCAL', text: 'só voz' }]);
  assert.deepEqual(comRecado?.lines, ['TEU AMOR ME ALCANÇOU']);
  assert.equal(slides.filter((s) => s.part === 0).length, 2);
});

test('organizeParts usa o padrão da igreja (linhas por slide)', () => {
  const lines = ['um dois', 'três quatro', 'cinco seis', 'sete oito'];
  const tres = deriveSong(normalizeRows(organizeParts([{ kind: 'VERSE', lines }], { maxC: 28, maxLines: 3 }))).slides;
  const duas = deriveSong(normalizeRows(organizeParts([{ kind: 'VERSE', lines }], { maxC: 28, maxLines: 2 }))).slides;
  assert.ok(tres.every((s) => s.lines.length <= 3));
  assert.ok(duas.every((s) => s.lines.length <= 2));
  assert.equal(duas.length, 2);
});

test('ida e volta (lyricsParts -> organizeParts) não mexe nos slides', () => {
  const format = { maxC: 28, maxLines: 3 };
  const rows = normalizeRows(organizeLyrics('Refrão\nÉs a luz da manhã que brilha sem parar\nÉs o meu cantar //Todos\n\nVerso\nAntes do sol', format));
  const back = normalizeRows(organizeParts(lyricsParts(rows), format));
  const strip = (r: WorshipRow[]) => deriveSong(r).slides.map((s) => [s.part, s.lines, s.cues]);
  assert.deepEqual(strip(back), strip(rows));
  assert.deepEqual(lyricsParts(rows)[0].lines.slice(-1), ['//Todos']);
});

test('ponteLyrics devolve formato, partes, slides e texto do Holyrics', () => {
  const rows = normalizeRows(organizeParts(PARTS));
  const out = ponteLyrics(rows, { maxChars: 28, maxLines: 3 });
  assert.equal(out.parts.length, 3);
  assert.equal(out.slides[0].part, 0);
  assert.match(out.holyricsText, /\/\/Vocal: só voz\nTEU AMOR ME ALCANÇOU/);
});

function build(options: { settings?: { lyricMaxChars: number; lyricMaxLines: number }; songRows?: WorshipRow[] } = {}) {
  const writes: { op: string; data: Record<string, unknown> }[] = [];
  const song = {
    id: SONG_ID, tenantId: TENANT_B, title: 'Luz', artist: null, musicalKey: null, bpm: null, timeSignature: null,
    holyricsId: null, rawLyrics: '', rows: options.songRows ?? [], status: 'READY', audioUrl: 'https://cdn/a.mp3',
    audioFileName: 'a.mp3', audioDurationSeconds: 200, audioSizeBytes: 1, referenceYoutubeId: null,
    readyAt: new Date('2026-11-20T10:00:00Z'), createdAt: new Date(), updatedAt: new Date(),
  };
  const prisma = {
    worshipSettings: { findUnique: async () => options.settings ?? null },
    worshipSong: {
      findMany: async ({ where }: { where: { tenantId: string } }) => (where.tenantId === TENANT_B ? [song, { ...song, id: 'x', title: 'Outra', artist: 'Lúz Band' }] : []),
      findFirst: async ({ where }: { where: { id: string; tenantId: string } }) =>
        where.id === song.id && where.tenantId === song.tenantId ? song : null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        writes.push({ op: 'create', data });
        return { ...song, ...data, id: 'novo', audioUrl: null, audioDurationSeconds: null, readyAt: null };
      },
      update: async ({ data }: { data: Record<string, unknown> }) => {
        writes.push({ op: 'update', data });
        return { ...song, ...data };
      },
    },
  };
  return { service: new WorshipPonteSongsService(prisma as never), writes };
}

test('preview usa o padrão da igreja e não grava', async () => {
  const { service, writes } = build({ settings: { lyricMaxChars: 20, lyricMaxLines: 2 } });
  const out = await service.preview(TENANT_B, { text: 'Um dois três quatro cinco seis sete\nOito nove\nDez onze' });
  assert.deepEqual(out.format, { maxChars: 20, maxLines: 2 });
  assert.ok(out.slides.every((s) => s.lines.length <= 2 && s.lines.every((l) => l.length <= 20)));
  assert.equal(writes.length, 0);
});

test('preview exige texto OU partes, e letra não vazia', async () => {
  const { service } = build();
  await assert.rejects(service.preview(TENANT_B, {}), BadRequestException);
  await assert.rejects(service.preview(TENANT_B, { text: 'a', parts: [] }), BadRequestException);
  await assert.rejects(service.preview(TENANT_B, { text: '   ' }), BadRequestException);
});

test('lista busca por título ou artista, sem acento, só da igreja da chave', async () => {
  const { service } = build();
  assert.deepEqual((await service.list(TENANT_B, 'luz')).items.map((s) => s.title), ['Luz', 'Outra']);
  assert.equal((await service.list(TENANT_A, '')).items.length, 0);
});

test('cria música em rascunho a partir das partes', async () => {
  const { service, writes } = build();
  const out = await service.create(TENANT_B, { title: ' Nova ', parts: PARTS, holyricsId: '123' });
  assert.equal(writes[0].data.tenantId, TENANT_B);
  assert.equal(writes[0].data.title, 'Nova');
  assert.notEqual(writes[0].data.status, 'READY');
  assert.match(String(writes[0].data.rawLyrics), /^Verso\n/);
  assert.equal(out.parts.length, 3);
  assert.equal(out.hasTimes, false);
});

test('trocar a letra de música com tempos exige confirmação e tira o "pronta"', async () => {
  const timed: WorshipRow[] = [{ id: 'a', type: 'lyric', text: 'Luz', part: { kind: 'VERSE', mood: null }, time: 3 }];
  const { service, writes } = build({ songRows: timed });
  await assert.rejects(service.update(TENANT_B, SONG_ID, { text: 'Nova letra' }), ConflictException);
  assert.equal(writes.length, 0);
  const out = await service.update(TENANT_B, SONG_ID, { text: 'Nova letra', confirmed: true });
  assert.equal(writes[0].data.readyAt, null);
  assert.notEqual(writes[0].data.status, 'READY');
  assert.equal(out.hasTimes, false);
});

test('música de outra igreja não é encontrada', async () => {
  const { service } = build();
  await assert.rejects(service.get(TENANT_A, SONG_ID), NotFoundException);
  await assert.rejects(service.update(TENANT_A, SONG_ID, { text: 'x' }), NotFoundException);
});

const pipe = new ValidationPipe(VALIDATION_PIPE_OPTIONS);
const parse = async <T>(metatype: Type<T>, body: unknown) => (await pipe.transform(body, { type: 'body', metatype })) as T;

test('DTOs da Ponte: partes válidas passam; campo a mais, tipo inválido e confirmação frouxa não', async () => {
  const dto = await parse(PonteCreateSongDto, { title: 'Luz', parts: PARTS });
  assert.equal(dto.parts?.length, 3);
  await assert.rejects(parse(PonteLyricsDto, { text: 'a', tenantId: TENANT_A }), BadRequestException);
  await assert.rejects(parse(PonteLyricsDto, { parts: [{ kind: 'REFRAO', lines: [] }] }), BadRequestException);
  await assert.rejects(parse(PonteUpdateSongDto, { text: 'a', confirmed: 'sim' }), BadRequestException);
  await assert.rejects(parse(PonteCreateSongDto, { text: 'a' }), BadRequestException);
});
