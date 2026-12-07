import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorshipSyncJob } from '@prisma/client';
import type { WorshipRow } from '../worship-document';
import type { TranscriptWord } from './lyrics-aligner';
import { TranscriberTimeout, TranscriberUnavailable } from './transcriber.client';
import { WorshipSyncWorker } from './worship-sync.worker';

const TENANT = '22222222-2222-4222-8222-222222222222';
const OTHER_TENANT = '11111111-1111-4111-8111-111111111111';
const SONG = '33333333-3333-4333-8333-333333333333';
const AUDIO = 'https://cdn/a.mp3';

const A = 'louvor ao rei dos reis';
const B = 'glorifica o senhor nosso deus';
const C = 'santo santo santo e o cordeiro';

/** Palavras transcritas a partir de `inicio`, uma a cada 0,5 s. */
function words(texto: string, inicio: number): TranscriptWord[] {
  return texto.split(/\s+/).map((word, i) => ({ word, start: inicio + i * 0.5, end: inicio + i * 0.5 + 0.4 }));
}

const TRANSCRIPT = [...words(A, 10), ...words(B, 20), ...words(C, 30)];

// Três slides (A, B, C), cada um de uma linha.
function songRows(extra: Partial<Record<'a' | 'b' | 'c', Partial<WorshipRow>>> = {}): WorshipRow[] {
  return [
    { id: 'a', type: 'lyric', text: A, part: { kind: 'VERSE', mood: 'WORSHIP' }, ...extra.a },
    { id: 'x1', type: 'break' },
    { id: 'b', type: 'lyric', text: B, ...extra.b },
    { id: 'c', type: 'lyric', text: C, part: { kind: 'CHORUS', mood: 'CELEBRATION' }, ...extra.c },
  ];
}

function job(overrides: Partial<WorshipSyncJob> = {}): WorshipSyncJob {
  return {
    id: 'job-1',
    tenantId: TENANT,
    songId: SONG,
    audioUrl: AUDIO,
    status: 'TRANSCRIBING',
    error: null,
    transcript: null,
    matchedSlides: null,
    totalSlides: null,
    createdAt: new Date('2026-12-06T10:00:00Z'),
    startedAt: new Date('2026-12-06T10:00:05Z'),
    finishedAt: null,
    ...overrides,
  };
}

interface Song {
  id: string;
  tenantId: string;
  audioUrl: string | null;
  audioDurationSeconds: number | null;
  readyAt: Date | null;
  rows: WorshipRow[];
  status: string;
  updatedAt: Date;
}

type Where = Record<string, unknown>;

function matches(row: Record<string, unknown>, where: Where): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      const c = cond as { in?: unknown[]; not?: unknown };
      if (c.in) return c.in.includes(row[key]);
      if ('not' in c) return row[key] !== c.not;
    }
    if (cond instanceof Date) return (row[key] as Date)?.getTime() === cond.getTime();
    return row[key] === cond;
  });
}

function build(opts: {
  song?: Partial<Song>;
  jobs?: WorshipSyncJob[];
  transcribe?: (audio: Buffer, prompt: string) => Promise<{ words: TranscriptWord[]; durationSeconds: number }>;
  /** Roda antes de cada gravação da música (simula alguém editando ao mesmo tempo). */
  beforeSongWrite?: (song: Song, attempt: number) => void;
} = {}) {
  const song: Song = {
    id: SONG,
    tenantId: TENANT,
    audioUrl: AUDIO,
    audioDurationSeconds: 60,
    readyAt: null,
    rows: songRows(),
    status: 'NEEDS_TIMING',
    updatedAt: new Date('2026-12-06T09:00:00Z'),
    ...opts.song,
  };
  const jobs = (opts.jobs ?? [job()]).map((j) => ({ ...j }));
  const transcriberCalls: Array<{ audio: Buffer; prompt: string }> = [];
  const songWrites: Array<Record<string, unknown>> = [];
  let writeAttempts = 0;
  const tick = () => new Date(song.updatedAt.getTime() + 1000);

  const prisma = {
    worshipSong: {
      findFirst: async ({ where }: { where: Where }) =>
        matches(song as unknown as Record<string, unknown>, where) ? structuredClone(song) : null,
      updateMany: async ({ where, data }: { where: Where; data: Record<string, unknown> }) => {
        opts.beforeSongWrite?.(song, writeAttempts++);
        if (!matches(song as unknown as Record<string, unknown>, where)) return { count: 0 };
        songWrites.push(data);
        Object.assign(song, structuredClone(data), { updatedAt: tick() });
        return { count: 1 };
      },
    },
    worshipSyncJob: {
      findFirst: async ({ where, orderBy }: { where: Where; orderBy?: Record<string, 'asc' | 'desc'> }) => {
        const found = jobs.filter((j) => matches(j as unknown as Record<string, unknown>, where));
        const [[key, dir]] = Object.entries(orderBy ?? { createdAt: 'asc' });
        found.sort((x, y) => {
          const a = ((x as unknown as Record<string, Date | null>)[key]?.getTime() ?? 0);
          const b = ((y as unknown as Record<string, Date | null>)[key]?.getTime() ?? 0);
          return dir === 'asc' ? a - b : b - a;
        });
        return found[0] ? structuredClone(found[0]) : null;
      },
      updateMany: async ({ where, data }: { where: Where; data: Partial<WorshipSyncJob> }) => {
        const hit = jobs.filter((j) => matches(j as unknown as Record<string, unknown>, where));
        hit.forEach((j) => Object.assign(j, data));
        return { count: hit.length };
      },
      deleteMany: async ({ where }: { where: Where }) => {
        const before = jobs.length;
        for (let i = jobs.length - 1; i >= 0; i--) {
          if (matches(jobs[i] as unknown as Record<string, unknown>, where)) jobs.splice(i, 1);
        }
        return { count: before - jobs.length };
      },
    },
  };
  const transcriber = {
    transcribe: async (audio: Buffer, prompt: string) => {
      transcriberCalls.push({ audio, prompt });
      return opts.transcribe ? opts.transcribe(audio, prompt) : { words: TRANSCRIPT, durationSeconds: 60 };
    },
  };
  const sync = { enabled: () => true };
  const worker = new WorshipSyncWorker(prisma as never, sync as never, transcriber as never);
  const downloads: string[] = [];
  worker.downloadAudio = async (url: string) => {
    downloads.push(url);
    return Buffer.from('mp3');
  };
  const timeOf = (id: string) => {
    const r = song.rows.find((x) => x.id === id)!;
    return r.time === undefined ? null : [r.time, r.timeSource];
  };
  return { worker, song, jobs, transcriberCalls, songWrites, downloads, timeOf, attempts: () => writeAttempts };
}

test('processa job: grava tempos SYNC e DONE com contagens', async () => {
  const t = build();
  await t.worker.process(t.jobs[0]);
  assert.deepEqual(['a', 'b', 'c'].map(t.timeOf), [[10, 'SYNC'], [20, 'SYNC'], [30, 'SYNC']]);
  assert.deepEqual(t.downloads, [AUDIO]);
  assert.equal(t.transcriberCalls.length, 1);
  // A letra vai como prompt, na ordem dos slides.
  assert.ok(t.transcriberCalls[0].prompt.toLowerCase().includes(A));
  assert.ok(t.transcriberCalls[0].prompt.toLowerCase().indexOf(A) < t.transcriberCalls[0].prompt.toLowerCase().indexOf(C));
  const done = t.jobs[0];
  assert.equal(done.status, 'DONE');
  assert.equal(done.matchedSlides, 3);
  assert.equal(done.totalSlides, 3);
  assert.equal(done.error, null);
  assert.ok(done.finishedAt instanceof Date);
  assert.deepEqual(done.transcript, TRANSCRIPT);
  // Situação recalculada como no update: completa, mas falta confirmar.
  assert.equal(t.song.status, 'NEEDS_TIMING');
  assert.equal(t.song.readyAt, null);
});

test('música pronta continua pronta quando os tempos SYNC são refeitos e ela segue completa', async () => {
  const readyAt = new Date('2026-12-01T10:00:00Z');
  const t = build({ song: { readyAt, status: 'READY' } });
  await t.worker.process(t.jobs[0]);
  assert.equal(t.song.status, 'READY');
  assert.equal(t.song.readyAt?.getTime(), readyAt.getTime());
});

test('o prompt é cortado em 4000 caracteres', async () => {
  const longo = 'palavra '.repeat(1000).trim();
  const t = build({ song: { rows: [{ id: 'a', type: 'lyric', text: longo.slice(0, 200), part: { kind: 'VERSE', mood: null } }, ...Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, type: 'lyric' as const, text: longo.slice(0, 200) }))] } });
  await t.worker.process(t.jobs[0]);
  assert.ok(t.transcriberCalls[0].prompt.length <= 4000);
});

test('slide só com recado no meio não desloca os tempos dos slides seguintes', async () => {
  const rows: WorshipRow[] = [
    { id: 'a', type: 'lyric', text: A, part: { kind: 'VERSE', mood: 'WORSHIP' } },
    { id: 'x1', type: 'break' },
    { id: 'q', type: 'cue', target: 'KEYS', text: 'Só teclado' },
    { id: 'x2', type: 'break' },
    { id: 'b', type: 'lyric', text: B },
    { id: 'x3', type: 'break' },
    { id: 'c', type: 'lyric', text: C },
  ];
  const t = build({ song: { rows } });
  await t.worker.process(t.jobs[0]);
  assert.deepEqual(['a', 'q', 'b', 'c'].map(t.timeOf), [[10, 'SYNC'], null, [20, 'SYNC'], [30, 'SYNC']]);
  assert.equal(t.jobs[0].totalSlides, 4);
  assert.equal(t.jobs[0].matchedSlides, 3);
});

test('preserva tempo MANUAL marcado durante o job', async () => {
  const t = build({
    transcribe: async () => {
      // Enquanto o transcritor trabalha, alguém marca o slide B à mão.
      t.song.rows = t.song.rows.map((r) => (r.id === 'b' ? { ...r, time: 18, timeSource: 'MANUAL' } : r));
      t.song.updatedAt = new Date('2026-12-06T09:30:00Z');
      return { words: TRANSCRIPT, durationSeconds: 60 };
    },
  });
  await t.worker.process(t.jobs[0]);
  assert.deepEqual(['a', 'b', 'c'].map(t.timeOf), [[10, 'SYNC'], [18, 'MANUAL'], [30, 'SYNC']]);
  assert.equal(t.jobs[0].status, 'DONE');
});

test('edição entre a releitura e a gravação: relê e reaplica sem perder o MANUAL', async () => {
  const t = build({
    beforeSongWrite: (song, attempt) => {
      if (attempt > 0) return;
      song.rows = song.rows.map((r) => (r.id === 'c' ? { ...r, time: 31, timeSource: 'MANUAL' } : r));
      song.updatedAt = new Date('2026-12-06T09:45:00Z');
    },
  });
  await t.worker.process(t.jobs[0]);
  assert.equal(t.attempts(), 2);
  assert.deepEqual(['a', 'b', 'c'].map(t.timeOf), [[10, 'SYNC'], [20, 'SYNC'], [31, 'MANUAL']]);
  assert.equal(t.jobs[0].status, 'DONE');
  assert.equal(t.jobs[0].matchedSlides, 2);
});

test('tempo SYNC fora de ordem com o MANUAL vizinho fica sem tempo e não conta como casado', async () => {
  // B marcado à mão em 35: o tempo SYNC de A (10) passa, o de C (30) ficaria antes dele.
  const t = build({ song: { rows: songRows({ b: { time: 35, timeSource: 'MANUAL' } }) } });
  await t.worker.process(t.jobs[0]);
  assert.deepEqual(['a', 'b', 'c'].map(t.timeOf), [[10, 'SYNC'], [35, 'MANUAL'], null]);
  assert.equal(t.jobs[0].matchedSlides, 1);
  assert.equal(t.jobs[0].totalSlides, 3);
});

test('áudio trocado → FAILED com a mensagem', async () => {
  const t = build({ song: { audioUrl: 'https://cdn/outro.mp3' } });
  await t.worker.process(t.jobs[0]);
  assert.equal(t.jobs[0].status, 'FAILED');
  assert.equal(t.jobs[0].error, 'O áudio da música mudou durante a sincronização.');
  assert.equal(t.transcriberCalls.length, 0);
  assert.equal(t.songWrites.length, 0);
});

test('áudio trocado durante a transcrição → FAILED sem alterar rows', async () => {
  const t = build({
    transcribe: async () => {
      t.song.audioUrl = 'https://cdn/outro.mp3';
      return { words: TRANSCRIPT, durationSeconds: 60 };
    },
  });
  await t.worker.process(t.jobs[0]);
  assert.equal(t.jobs[0].status, 'FAILED');
  assert.equal(t.jobs[0].error, 'O áudio da música mudou durante a sincronização.');
  assert.equal(t.songWrites.length, 0);
});

test('transcrição vazia → FAILED sem alterar rows', async () => {
  const t = build({ transcribe: async () => ({ words: words('eu te', 1), durationSeconds: 60 }) });
  await t.worker.process(t.jobs[0]);
  assert.equal(t.jobs[0].status, 'FAILED');
  assert.equal(t.jobs[0].error, 'O áudio-guia não tem voz suficiente para sincronizar.');
  assert.ok(t.jobs[0].finishedAt instanceof Date);
  assert.equal(t.songWrites.length, 0);
});

test('transcritor fora do ar → FAILED com a mensagem', async () => {
  const t = build({
    transcribe: async () => {
      throw new TranscriberUnavailable('ECONNREFUSED');
    },
  });
  await t.worker.process(t.jobs[0]);
  assert.equal(t.jobs[0].status, 'FAILED');
  assert.equal(t.jobs[0].error, 'O serviço de transcrição está fora do ar. Tente de novo em alguns minutos.');
  assert.equal(t.songWrites.length, 0);
});

test('transcrição que passa do tempo → FAILED com a mensagem', async () => {
  const t = build({
    transcribe: async () => {
      throw new TranscriberTimeout();
    },
  });
  await t.worker.process(t.jobs[0]);
  assert.equal(t.jobs[0].error, 'A transcrição passou de 10 minutos.');
});

test('erro inesperado → FAILED com mensagem genérica (detalhe só no log)', async () => {
  const t = build({
    transcribe: async () => {
      throw new Error('HTTP 500: stack interna');
    },
  });
  await t.worker.process(t.jobs[0]);
  assert.equal(t.jobs[0].status, 'FAILED');
  assert.equal(t.jobs[0].error, 'Não foi possível sincronizar esta música.');
});

test('reusa transcript do job anterior do mesmo áudio sem chamar o transcritor', async () => {
  const previous = job({
    id: 'job-0',
    status: 'DONE',
    transcript: TRANSCRIPT as never,
    createdAt: new Date('2026-12-05T10:00:00Z'),
    finishedAt: new Date('2026-12-05T10:05:00Z'),
  });
  // Um DONE de outro áudio e um de outro tenant não servem.
  const otherAudio = job({ id: 'job-x', status: 'DONE', audioUrl: 'https://cdn/velho.mp3', transcript: words('nada a ver aqui hoje', 1) as never, finishedAt: new Date('2026-12-05T11:00:00Z') });
  const otherTenant = job({ id: 'job-y', tenantId: OTHER_TENANT, status: 'DONE', transcript: words('nada a ver aqui hoje', 1) as never, finishedAt: new Date('2026-12-05T12:00:00Z') });
  const t = build({ jobs: [job(), previous, otherAudio, otherTenant] });
  await t.worker.process(t.jobs[0]);
  assert.equal(t.transcriberCalls.length, 0);
  assert.equal(t.downloads.length, 0);
  assert.deepEqual(['a', 'b', 'c'].map(t.timeOf), [[10, 'SYNC'], [20, 'SYNC'], [30, 'SYNC']]);
  assert.equal(t.jobs[0].status, 'DONE');
});

test('resetStuck volta TRANSCRIBING para QUEUED', async () => {
  const t = build({
    jobs: [
      job({ id: 'j1', status: 'TRANSCRIBING' }),
      job({ id: 'j2', status: 'ALIGNING' }),
      job({ id: 'j3', status: 'DONE' }),
      job({ id: 'j4', status: 'FAILED' }),
    ],
  });
  await t.worker.resetStuck();
  assert.deepEqual(t.jobs.map((j) => j.status), ['QUEUED', 'QUEUED', 'DONE', 'FAILED']);
});

test('tick reivindica o QUEUED mais antigo e apaga os duplicados da mesma música', async () => {
  const t = build({
    jobs: [
      job({ id: 'novo', status: 'QUEUED', startedAt: null, createdAt: new Date('2026-12-06T10:00:02Z') }),
      job({ id: 'velho', status: 'QUEUED', startedAt: null, createdAt: new Date('2026-12-06T10:00:01Z') }),
      job({ id: 'outro-tenant', tenantId: OTHER_TENANT, status: 'QUEUED', startedAt: null, createdAt: new Date('2026-12-06T10:00:03Z') }),
    ],
  });
  await t.worker.tick();
  const byId = Object.fromEntries(t.jobs.map((j) => [j.id, j]));
  assert.equal(byId.velho.status, 'DONE');
  assert.ok(byId.velho.startedAt instanceof Date);
  assert.equal(byId.novo, undefined);
  assert.equal(byId['outro-tenant'].status, 'QUEUED');
  assert.equal(t.transcriberCalls.length, 1);
});

test('tick não processa dois jobs ao mesmo tempo', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const t = build({
    jobs: [
      job({ id: 'j1', status: 'QUEUED', startedAt: null, createdAt: new Date('2026-12-06T10:00:01Z') }),
      job({ id: 'j2', songId: 'outra', status: 'QUEUED', startedAt: null, createdAt: new Date('2026-12-06T10:00:02Z') }),
    ],
    transcribe: async () => {
      await gate;
      return { words: TRANSCRIPT, durationSeconds: 60 };
    },
  });
  const first = t.worker.tick();
  await new Promise((r) => setImmediate(r));
  await t.worker.tick();
  assert.equal(t.jobs.find((j) => j.id === 'j2')!.status, 'QUEUED');
  release();
  await first;
  assert.equal(t.jobs.find((j) => j.id === 'j1')!.status, 'DONE');
  assert.equal(t.transcriberCalls.length, 1);
});

test('tick sem job na fila não faz nada', async () => {
  const t = build({ jobs: [job({ status: 'DONE' })] });
  await t.worker.tick();
  assert.equal(t.transcriberCalls.length, 0);
});
