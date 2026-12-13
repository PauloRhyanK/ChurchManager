import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { WorshipSong } from '@prisma/client';
import { WorshipSongsService } from './worship-songs.service';
import type { WorshipRow } from './worship-document';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const SONG = '33333333-3333-4333-8333-333333333333';

const COMPLETE: WorshipRow[] = [
  { id: 'a', type: 'lyric', text: 'Antes do sol nascer', part: { kind: 'VERSE', mood: 'WORSHIP' }, time: 1 },
  { id: 'b', type: 'lyric', text: 'És a luz da manhã', part: { kind: 'CHORUS', mood: 'CELEBRATION' }, time: 9 },
];

function build(
  overrides: Partial<WorshipSong> = {},
  inServices = 0,
  lyricSettings: { lyricMaxChars: number; lyricMaxLines: number } | null = null,
  syncOpts: { enabled?: boolean; fail?: boolean } = {},
) {
  const row: WorshipSong = {
    id: SONG,
    tenantId: TENANT_B,
    title: 'Luz da Manhã',
    artist: null,
    musicalKey: null,
    bpm: null,
    timeSignature: null,
    holyricsId: null,
    rawLyrics: 'Antes do sol nascer\n\nÉs a luz da manhã',
    rows: COMPLETE as never,
    status: 'NEEDS_TIMING',
    audioUrl: 'https://cdn/a.mp3',
    audioFileName: 'a.mp3',
    audioDurationSeconds: 60,
    audioSizeBytes: 10,
    referenceYoutubeId: null,
    readyAt: null,
    createdAt: new Date('2026-11-20T10:00:00Z'),
    updatedAt: new Date('2026-11-20T10:00:00Z'),
    ...overrides,
  };
  const songList: WorshipSong[] = [];
  const lyricsById: Record<string, string> = {};
  const writes: Array<{ op: string; data?: Record<string, unknown> }> = [];
  const deleted: Array<string | null> = [];
  const settingsReads: unknown[] = [];
  const prisma = {
    worshipSong: {
      findMany: async (args: { select?: unknown; where?: { id?: { in: string[] } } }) =>
        args.select
          ? (args.where?.id?.in ?? []).map((id) => ({ id, rawLyrics: lyricsById[id] ?? '' }))
          : songList,
      findFirst: async ({ where }: { where: { id: string; tenantId: string } }) =>
        where.id === row.id && where.tenantId === row.tenantId ? { ...row } : null,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        writes.push({ op: 'update', data });
        return { ...row, ...data };
      },
      delete: async () => {
        writes.push({ op: 'delete' });
        return row;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        writes.push({ op: 'create', data });
        return { ...row, audioUrl: null, audioDurationSeconds: null, ...data };
      },
    },
    worshipServiceSong: { count: async () => inServices },
    worshipSettings: {
      findUnique: async ({ where }: { where: unknown }) => {
        settingsReads.push(where);
        return lyricSettings;
      },
    },
  };
  const storage = {
    uploadAudio: async () => ({ url: 'https://cdn/novo.mp3', sizeBytes: 123 }),
    deleteFileByPublicUrl: async (url: string | null) => {
      deleted.push(url);
    },
  };
  const youtube = {
    search: async () => [],
    import: async () => ({
      title: 'Música YT',
      lyrics: 'Letra YT',
      audio: { url: 'https://cdn/yt.mp3', fileName: 'musica-yt.mp3', durationSeconds: 180, sizeBytes: 500 },
    }),
  };
  const syncRequests: Array<[string, string]> = [];
  const sync = {
    enabled: () => syncOpts.enabled ?? true,
    request: async (tenantId: string, songId: string) => {
      syncRequests.push([tenantId, songId]);
      if (syncOpts.fail) throw new Error('fila indisponível');
      return { id: 'job', status: 'QUEUED' };
    },
  };
  return {
    svc: new WorshipSongsService(prisma as never, storage as never, youtube as never, sync as never),
    songList,
    lyricsById,
    row,
    writes,
    deleted,
    settingsReads,
    syncRequests,
  };
}

test('id de outro tenant → 404 e nada é escrito, em toda rota de escrita', async () => {
  const { svc, writes, deleted } = build();
  const calls: Array<() => Promise<unknown>> = [
    () => svc.get(TENANT_A, SONG),
    () => svc.update(TENANT_A, SONG, { title: 'x' }),
    () => svc.organize(TENANT_A, SONG, {}),
    () => svc.setAudio(TENANT_A, SONG, { buffer: Buffer.from('x') }, {}),
    () => svc.setYoutubeAudio(TENANT_A, SONG, 'yt-id'),
    () => svc.removeAudio(TENANT_A, SONG),
    () => svc.setReferenceYoutube(TENANT_A, SONG, 'dQw4w9WgXcQ'),
    () => svc.removeReferenceYoutube(TENANT_A, SONG),
    () => svc.markReady(TENANT_A, SONG),
    () => svc.unmarkReady(TENANT_A, SONG),
    () => svc.remove(TENANT_A, SONG),
  ];
  for (const call of calls) await assert.rejects(call(), NotFoundException);
  assert.deepEqual(writes, []);
  assert.deepEqual(deleted, []);
});

test('criar com organize já devolve as partes; sem letra fica Rascunho', async () => {
  const { svc } = build();
  const organized = await svc.create(TENANT_B, { title: 'Nova', rawLyrics: 'Linha um\n\nLinha dois', organize: true });
  assert.equal(organized.slideCount, 2);
  assert.equal(organized.status, 'NEEDS_TIMING');
  const draft = await svc.create(TENANT_B, { title: 'Só o nome' });
  assert.equal(draft.status, 'DRAFT');
  assert.deepEqual(draft.rows, []);
});

test('criar e reorganizar usam os limites configurados no tenant autenticado', async () => {
  const lyrics = 'Linha um\nLinha dois\nLinha três';
  const configured = build({}, 0, { lyricMaxChars: 50, lyricMaxLines: 2 });
  const created = await configured.svc.create(TENANT_B, { title: 'Nova', rawLyrics: lyrics, organize: true });
  assert.equal(created.slideCount, 2);
  assert.deepEqual(configured.settingsReads, [{ tenantId: TENANT_B }]);

  const reorganized = build({ rawLyrics: lyrics }, 0, { lyricMaxChars: 50, lyricMaxLines: 2 });
  const song = await reorganized.svc.organize(TENANT_B, SONG, {});
  assert.equal(song.slideCount, 2);
  assert.deepEqual(reorganized.settingsReads, [{ tenantId: TENANT_B }]);
});

test('criar com audio recebido já vincula o arquivo', async () => {
  const { svc } = build();
  const created = await svc.create(TENANT_B, {
    title: 'Com áudio',
    rawLyrics: 'Linha um',
    organize: true,
    audio: { url: 'https://cdn/link.mp3', fileName: 'link.mp3', durationSeconds: 120, sizeBytes: 5000 },
  });
  assert.equal(created.audio?.url, 'https://cdn/link.mp3');
  assert.equal(created.audio?.durationSeconds, 120);
});

test('create com áudio enfileira; sem áudio não', async () => {
  const withAudio = build();
  await withAudio.svc.create(TENANT_B, {
    title: 'Com áudio',
    rawLyrics: 'Linha um',
    organize: true,
    audio: { url: 'https://cdn/link.mp3', durationSeconds: 120 },
  });
  assert.deepEqual(withAudio.syncRequests, [[TENANT_B, SONG]]);

  const withoutAudio = build();
  await withoutAudio.svc.create(TENANT_B, { title: 'Sem áudio', rawLyrics: 'Linha um', organize: true });
  assert.deepEqual(withoutAudio.syncRequests, []);
});

test('create não enfileira com a sincronização desligada, e falha na fila não impede a criação', async () => {
  const off = build({}, 0, null, { enabled: false });
  await off.svc.create(TENANT_B, { title: 'X', audio: { url: 'https://cdn/link.mp3' } });
  assert.deepEqual(off.syncRequests, []);

  const failing = build({}, 0, null, { fail: true });
  const created = await failing.svc.create(TENANT_B, { title: 'X', audio: { url: 'https://cdn/link.mp3' } });
  assert.equal(created.audio?.url, 'https://cdn/link.mp3');
  assert.equal(failing.syncRequests.length, 1);
});

test('setYoutubeAudio baixa o áudio do YouTube e atualiza a música', async () => {
  const { svc, writes, deleted } = build({ status: 'READY', readyAt: new Date() });
  const out = await svc.setYoutubeAudio(TENANT_B, SONG, 'abc123');
  assert.equal(out.audio?.url, 'https://cdn/yt.mp3');
  assert.equal(out.audio?.fileName, 'musica-yt.mp3');
  assert.deepEqual(deleted, ['https://cdn/a.mp3']);
  assert.equal(writes[0].data?.status, 'NEEDS_TIMING');
});

test('referência do YouTube: salva só o ID do vídeo e não mexe no áudio-guia nem na situação', async () => {
  const readyAt = new Date('2026-11-21T10:00:00Z');
  const { svc, writes, deleted } = build({ status: 'READY', readyAt });
  const out = await svc.setReferenceYoutube(TENANT_B, SONG, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30s');
  assert.equal(out.referenceYoutubeId, 'dQw4w9WgXcQ');
  assert.equal(out.audio?.url, 'https://cdn/a.mp3');
  assert.equal(out.status, 'READY');
  assert.deepEqual(writes, [{ op: 'update', data: { referenceYoutubeId: 'dQw4w9WgXcQ' } }]);
  assert.deepEqual(deleted, []);
});

test('referência do YouTube: link que não é de vídeo do YouTube → 400 e nada é escrito', async () => {
  const { svc, writes } = build();
  for (const bad of ['https://vimeo.com/123', 'abc', 'https://www.youtube.com/channel/UCxyz']) {
    await assert.rejects(svc.setReferenceYoutube(TENANT_B, SONG, bad), BadRequestException);
  }
  assert.deepEqual(writes, []);
});

test('tirar a referência do YouTube limpa só o campo dela', async () => {
  const { svc, writes } = build({ referenceYoutubeId: 'dQw4w9WgXcQ' });
  const out = await svc.removeReferenceYoutube(TENANT_B, SONG);
  assert.equal(out.referenceYoutubeId, null);
  assert.equal(out.audio?.url, 'https://cdn/a.mp3');
  assert.deepEqual(writes, [{ op: 'update', data: { referenceYoutubeId: null } }]);
});

test('marcar como pronta: completa passa; incompleta responde 400 dizendo o que falta', async () => {
  const ok = build();
  const ready = await ok.svc.markReady(TENANT_B, SONG);
  assert.equal(ready.status, 'READY');
  assert.equal(ok.writes[0].data?.status, 'READY');

  const semAudio = build({ audioUrl: null, audioDurationSeconds: null });
  await assert.rejects(semAudio.svc.markReady(TENANT_B, SONG), (err: unknown) => {
    assert.ok(err instanceof BadRequestException);
    assert.match(err.message, /enviar o áudio/);
    return true;
  });
  assert.deepEqual(semAudio.writes, []);

  const foraDeOrdem = build({ rows: [COMPLETE[0], { ...COMPLETE[1], time: 0.5 }] as never });
  await assert.rejects(foraDeOrdem.svc.markReady(TENANT_B, SONG), /marcar o tempo de todos os slides/);

  const rascunho = build({ rows: [] });
  await assert.rejects(rascunho.svc.markReady(TENANT_B, SONG), /letra organizada/);
});

test('edição que quebra uma música pronta derruba o "pronta"', async () => {
  const { svc, writes } = build({ status: 'READY', readyAt: new Date() });
  const semTempo = [COMPLETE[0], { id: 'b', type: 'lyric' as const, text: 'És a luz', part: COMPLETE[1].part }];
  const out = await svc.update(TENANT_B, SONG, { rows: semTempo });
  assert.equal(out.status, 'NEEDS_TIMING');
  assert.deepEqual(out.pending, ['TIMES']);
  assert.equal(writes[0].data?.readyAt, null);
});

test('edição que mantém a música completa não mexe no "pronta"', async () => {
  const readyAt = new Date();
  const { svc, writes } = build({ status: 'READY', readyAt });
  const out = await svc.update(TENANT_B, SONG, { title: 'Outro nome' });
  assert.equal(out.status, 'READY');
  assert.equal(writes[0].data?.readyAt, readyAt);
  assert.equal(writes[0].data?.rows, undefined, 'sem rows no corpo, o documento não é regravado');
});

test('organizar de novo apaga tempos e o "pronta"', async () => {
  const { svc } = build({ status: 'READY', readyAt: new Date() });
  const out = await svc.organize(TENANT_B, SONG, {});
  assert.equal(out.status, 'NEEDS_TIMING');
  assert.ok(out.rows.every((r) => r.time === undefined));
  assert.deepEqual(out.pending, ['TIMES']);
});

test('trocar o áudio apaga o arquivo anterior; remover derruba para pendente', async () => {
  const { svc, deleted, writes } = build({ status: 'READY', readyAt: new Date() });
  const out = await svc.setAudio(TENANT_B, SONG, { buffer: Buffer.from('x'), originalname: 'novo.mp3' }, { durationSeconds: 30 });
  assert.equal(out.audio?.url, 'https://cdn/novo.mp3');
  assert.equal(out.audio?.fileName, 'novo.mp3');
  assert.deepEqual(deleted, ['https://cdn/a.mp3']);
  assert.equal(writes[0].data?.status, 'NEEDS_TIMING', 'tempos marcados contra outro arquivo: volta a conferir');
  assert.equal(writes[0].data?.readyAt, null);
  assert.deepEqual(out.pending, ['CONFIRM']);

  const removed = build({ status: 'READY', readyAt: new Date() });
  const semAudio = await removed.svc.removeAudio(TENANT_B, SONG);
  assert.equal(semAudio.audio, null);
  assert.deepEqual(semAudio.pending, ['AUDIO']);
});

test('apagar o áudio tira os tempos SYNC e mantém MANUAL', async () => {
  const rows: WorshipRow[] = [
    { id: 'a', type: 'lyric', text: 'Antes do sol nascer', part: { kind: 'VERSE', mood: 'WORSHIP' }, time: 1, timeSource: 'SYNC' },
    { id: 'b', type: 'lyric', text: 'És a luz da manhã', part: { kind: 'CHORUS', mood: 'CELEBRATION' }, time: 9, timeSource: 'MANUAL' },
  ];
  const { svc, writes } = build({ rows: rows as never });
  await svc.removeAudio(TENANT_B, SONG);
  const saved = writes[0].data?.rows as WorshipRow[];
  assert.equal(saved.find((r) => r.id === 'a')?.time, undefined);
  assert.equal(saved.find((r) => r.id === 'b')?.time, 9);
  assert.equal(saved.find((r) => r.id === 'b')?.timeSource, 'MANUAL');
});

test('áudio novo mais curto que os tempos marcados deixa de estar pronta', async () => {
  const { svc } = build({ status: 'READY', readyAt: new Date() });
  const out = await svc.setAudio(TENANT_B, SONG, { buffer: Buffer.from('x') }, { durationSeconds: 5 });
  assert.equal(out.status, 'NEEDS_TIMING');
  assert.deepEqual(out.pending, ['TIMES']);
});

test('música em roteiro não pode ser apagada (409)', async () => {
  const { svc, writes } = build({}, 2);
  await assert.rejects(svc.remove(TENANT_B, SONG), ConflictException);
  assert.deepEqual(writes, []);
  const livre = build();
  await livre.svc.remove(TENANT_B, SONG);
  assert.deepEqual(livre.writes.map((w) => w.op), ['delete']);
  assert.deepEqual(livre.deleted, ['https://cdn/a.mp3']);
});

const SYNCED: WorshipRow[] = [
  { id: 'a', type: 'lyric', text: 'Antes do sol nascer', part: { kind: 'VERSE', mood: 'WORSHIP' }, time: 1, timeSource: 'SYNC' },
  { id: 'b', type: 'lyric', text: 'És a luz da manhã', part: { kind: 'CHORUS', mood: 'CELEBRATION' }, time: 9, timeSource: 'SYNC' },
];
const untimed = (rows: WorshipRow[]): WorshipRow[] => rows.map(({ time: _t, timeSource: _s, ...rest }) => rest);

test('update: linha sem tempo não apaga o tempo SYNC guardado na mesma linha', async () => {
  const { svc, writes } = build({ rows: SYNCED as never });
  const out = await svc.update(TENANT_B, SONG, { rows: untimed(SYNCED) });
  const saved = writes[0].data?.rows as WorshipRow[];
  assert.deepEqual(saved.map((r) => [r.id, r.time, r.timeSource]), [['a', 1, 'SYNC'], ['b', 9, 'SYNC']]);
  assert.deepEqual(out.pending, ['CONFIRM'], 'a situação é calculada com os tempos preservados');
});

test('update: tempo MANUAL enviado pelo cliente substitui o SYNC', async () => {
  const { svc, writes } = build({ rows: SYNCED as never });
  const rows = untimed(SYNCED);
  rows[1] = { ...rows[1], time: 12, timeSource: 'MANUAL' };
  await svc.update(TENANT_B, SONG, { rows });
  const saved = writes[0].data?.rows as WorshipRow[];
  assert.deepEqual(saved.map((r) => [r.id, r.time, r.timeSource]), [['a', 1, 'SYNC'], ['b', 12, 'MANUAL']]);
});

test('update: tempo SYNC velho do cliente é trocado pelo SYNC guardado (o tempo SYNC é do servidor)', async () => {
  // Uma nova sincronização gravou b = 9; o editor ainda tinha o b = 5 da sincronização anterior.
  const { svc, writes } = build({ rows: SYNCED as never });
  const rows = SYNCED.map((r) => ({ ...r }));
  rows[1] = { ...rows[1], time: 5, timeSource: 'SYNC' };
  await svc.update(TENANT_B, SONG, { rows });
  const saved = writes[0].data?.rows as WorshipRow[];
  assert.deepEqual(saved.map((r) => [r.id, r.time, r.timeSource]), [['a', 1, 'SYNC'], ['b', 9, 'SYNC']]);
});

test('update: tempo SYNC do cliente em linha cujo tempo a sincronização limpou fica sem tempo', async () => {
  const cleared = [SYNCED[0], untimed(SYNCED)[1]];
  const { svc, writes } = build({ rows: cleared as never });
  await svc.update(TENANT_B, SONG, { rows: SYNCED.map((r) => ({ ...r })) });
  const saved = writes[0].data?.rows as WorshipRow[];
  assert.deepEqual(saved.map((r) => [r.id, r.time, r.timeSource]), [['a', 1, 'SYNC'], ['b', undefined, undefined]]);
});

test('update: tempo SYNC do cliente sobre tempo MANUAL guardado ou em linha nova fica sem tempo', async () => {
  const stored = [{ ...SYNCED[0], time: 1, timeSource: 'MANUAL' as const }, SYNCED[1]];
  const { svc, writes } = build({ rows: stored as never });
  const rows: WorshipRow[] = [
    { ...SYNCED[0], time: 3, timeSource: 'SYNC' },
    SYNCED[1],
    { id: 'nova', type: 'lyric', text: 'Linha nova', part: { kind: 'BRIDGE', mood: 'WORSHIP' }, time: 20, timeSource: 'SYNC' },
  ];
  await svc.update(TENANT_B, SONG, { rows });
  const saved = writes[0].data?.rows as WorshipRow[];
  assert.deepEqual(saved.map((r) => [r.id, r.time, r.timeSource]), [
    ['a', undefined, undefined],
    ['b', 9, 'SYNC'],
    ['nova', undefined, undefined],
  ]);
});

test('update: tempo SYNC movido para uma instrução nova no começo do slide é mantido', async () => {
  // insertCue: a instrução nova abre o slide e leva a parte e o tempo SYNC da linha "a".
  const { svc, writes } = build({ rows: SYNCED as never });
  const rows: WorshipRow[] = [
    { id: 'cue', type: 'cue', target: 'ALL', text: 'Só voz', part: SYNCED[0].part, time: 1, timeSource: 'SYNC' },
    { id: 'a', type: 'lyric', text: 'Antes do sol nascer' },
    SYNCED[1],
  ];
  await svc.update(TENANT_B, SONG, { rows });
  const saved = writes[0].data?.rows as WorshipRow[];
  assert.deepEqual(saved.map((r) => [r.id, r.time, r.timeSource]), [
    ['cue', 1, 'SYNC'],
    ['a', undefined, undefined],
    ['b', 9, 'SYNC'],
  ]);
});

test('update: tempo SYNC movido vale com diferença de até 0,005 s', async () => {
  const { svc, writes } = build({ rows: SYNCED as never });
  const rows: WorshipRow[] = [
    { id: 'cue', type: 'cue', target: 'ALL', text: 'Só voz', part: SYNCED[0].part, time: 1.004, timeSource: 'SYNC' },
    { id: 'a', type: 'lyric', text: 'Antes do sol nascer' },
    SYNCED[1],
  ];
  await svc.update(TENANT_B, SONG, { rows });
  const saved = writes[0].data?.rows as WorshipRow[];
  assert.deepEqual(saved[0].timeSource, 'SYNC');
  assert.ok(Math.abs((saved[0].time ?? 0) - 1) <= 0.005);
});

test('update: valor SYNC velho que não está mais guardado em nenhuma linha é descartado', async () => {
  const { svc, writes } = build({ rows: SYNCED as never });
  const rows: WorshipRow[] = [
    { id: 'cue', type: 'cue', target: 'ALL', text: 'Só voz', part: SYNCED[0].part, time: 4, timeSource: 'SYNC' },
    { id: 'a', type: 'lyric', text: 'Antes do sol nascer' },
    SYNCED[1],
  ];
  await svc.update(TENANT_B, SONG, { rows });
  const saved = writes[0].data?.rows as WorshipRow[];
  assert.deepEqual(saved.map((r) => [r.id, r.time, r.timeSource]), [
    ['cue', undefined, undefined],
    ['a', undefined, undefined],
    ['b', 9, 'SYNC'],
  ]);
});

test('update: tempo AI enviado pelo cliente também vence o SYNC guardado', async () => {
  const { svc, writes } = build({ rows: SYNCED as never });
  const rows = SYNCED.map((r) => ({ ...r }));
  rows[0] = { ...rows[0], time: 2, timeSource: 'AI' };
  await svc.update(TENANT_B, SONG, { rows });
  const saved = writes[0].data?.rows as WorshipRow[];
  assert.deepEqual(saved.map((r) => [r.id, r.time, r.timeSource]), [['a', 2, 'AI'], ['b', 9, 'SYNC']]);
});

test('update: tempo MANUAL guardado não é protegido; o cliente pode limpá-lo', async () => {
  const manual = SYNCED.map((r) => ({ ...r, timeSource: 'MANUAL' as const }));
  const { svc, writes } = build({ rows: manual as never });
  await svc.update(TENANT_B, SONG, { rows: untimed(manual) });
  const saved = writes[0].data?.rows as WorshipRow[];
  assert.ok(saved.every((r) => r.time === undefined || r.time === null));
});

const MIXED: WorshipRow[] = [
  { id: 'a', type: 'lyric', text: 'Antes do sol nascer', part: { kind: 'VERSE', mood: 'WORSHIP' }, time: 1, timeSource: 'SYNC' },
  { id: 'b', type: 'lyric', text: 'És a luz da manhã', part: { kind: 'CHORUS', mood: 'CELEBRATION' }, time: 9, timeSource: 'MANUAL' },
  { id: 'c', type: 'lyric', text: 'Glória', part: { kind: 'BRIDGE', mood: 'WORSHIP' }, time: 20, timeSource: 'AI' },
];

for (const [name, run] of [
  ['setAudio', (svc: WorshipSongsService) => svc.setAudio(TENANT_B, SONG, { buffer: Buffer.from('x') }, { durationSeconds: 60 })],
  ['setYoutubeAudio', (svc: WorshipSongsService) => svc.setYoutubeAudio(TENANT_B, SONG, 'abc123')],
] as const) {
  test(`${name}: limpa os tempos SYNC (eram do áudio anterior), mantém MANUAL e AI e enfileira a sincronização`, async () => {
    const { svc, writes, syncRequests } = build({ rows: MIXED as never });
    const out = await run(svc);
    const saved = writes[0].data?.rows as WorshipRow[];
    assert.deepEqual(saved.map((r) => [r.id, r.time ?? null, r.timeSource ?? null]), [
      ['a', null, null],
      ['b', 9, 'MANUAL'],
      ['c', 20, 'AI'],
    ]);
    assert.deepEqual(out.pending, ['TIMES']);
    assert.deepEqual(syncRequests, [[TENANT_B, SONG]]);
  });

  test(`${name}: sem tempo SYNC o documento não é regravado; sincronização desligada ou com falha não impede a troca`, async () => {
    const plain = build();
    await run(plain.svc);
    assert.equal(plain.writes[0].data?.rows, undefined);

    const off = build({}, 0, null, { enabled: false });
    await run(off.svc);
    assert.deepEqual(off.syncRequests, []);

    const failing = build({}, 0, null, { fail: true });
    const out = await run(failing.svc);
    assert.ok(out.audio?.url);
    assert.equal(failing.syncRequests.length, 1);
  });
}

test('busca: título primeiro; trecho da letra entra depois, sem pontuação nem acento', async () => {
  const { svc, songList, lyricsById, row } = build();
  const mk = (id: string, title: string, lyrics: string) => {
    lyricsById[id] = lyrics;
    return { ...row, id, title, tenantId: TENANT_A, rawLyrics: '' };
  };
  songList.push(
    mk('s1', 'Aleluia', 'Santo, Santo é o Senhor\nque a casa encha'),
    mk('s2', 'Casa de Oração', 'Entra na sala'),
    mk('s3', 'Zeta', 'Dentro da CASA\nde Deus'),
    mk('s4', 'Outra', 'Nada a ver'),
  );
  const found = await svc.list(TENANT_A, { q: 'casa' });
  assert.deepEqual(found.items.map((s) => [s.id, (s as { matchedBy?: string }).matchedBy]), [
    ['s2', 'title'],
    ['s1', 'lyrics'],
    ['s3', 'lyrics'],
  ]);
  const phrase = await svc.list(TENANT_A, { q: 'é o senhor que a CASA' });
  assert.deepEqual(phrase.items.map((s) => s.id), ['s1']);
  const all = await svc.list(TENANT_A, {});
  assert.equal(all.items.length, 4);
  assert.equal((all.items[0] as { matchedBy?: string }).matchedBy, undefined);
});
