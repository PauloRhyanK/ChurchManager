import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { WorshipSyncJob } from '@prisma/client';
import { WorshipSyncService, readWorshipSyncConfig } from './worship-sync.service';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const SONG = '33333333-3333-4333-8333-333333333333';

function job(overrides: Partial<WorshipSyncJob> = {}): WorshipSyncJob {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    tenantId: TENANT_B,
    songId: SONG,
    audioUrl: 'https://cdn/a.mp3',
    status: 'QUEUED',
    error: null,
    transcript: [{ word: 'luz', start: 1, end: 1.4 }] as never,
    matchedSlides: null,
    totalSlides: null,
    createdAt: new Date('2026-12-06T10:00:00Z'),
    startedAt: null,
    finishedAt: null,
    ...overrides,
  };
}

function build(
  song: { audioUrl: string | null; audioDurationSeconds: number | null } = { audioUrl: 'https://cdn/a.mp3', audioDurationSeconds: 200 },
  jobs: WorshipSyncJob[] = [],
  transcriberUrl: string | null = 'http://transcriber:8000',
) {
  const created: Array<Record<string, unknown>> = [];
  const jobQueries: Array<Record<string, unknown>> = [];
  const prisma = {
    worshipSong: {
      findFirst: async ({ where }: { where: { id: string; tenantId: string } }) =>
        where.id === SONG && where.tenantId === TENANT_B ? { id: SONG, tenantId: TENANT_B, ...song } : null,
    },
    worshipSyncJob: {
      findFirst: async ({ where }: { where: { tenantId: string; songId: string; audioUrl?: string; status?: { in: string[] } } }) => {
        jobQueries.push(where);
        const found = jobs
          .filter((j) => j.tenantId === where.tenantId && j.songId === where.songId)
          .filter((j) => !where.audioUrl || j.audioUrl === where.audioUrl)
          .filter((j) => !where.status || where.status.in.includes(j.status))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return found[0] ? { ...found[0] } : null;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return job({ ...(data as Partial<WorshipSyncJob>), id: '55555555-5555-4555-8555-555555555555', transcript: null });
      },
    },
  };
  const service = new WorshipSyncService(
    prisma as never,
    readWorshipSyncConfig(transcriberUrl ? { TRANSCRIBER_URL: transcriberUrl } : {}),
  );
  return { service, created, jobQueries };
}

test('request cria job QUEUED com o audioUrl da música', async () => {
  const { service, created } = build();
  const view = await service.request(TENANT_B, SONG);
  assert.deepEqual(created, [{ tenantId: TENANT_B, songId: SONG, audioUrl: 'https://cdn/a.mp3', status: 'QUEUED' }]);
  assert.equal(view.status, 'QUEUED');
  assert.equal(view.id, '55555555-5555-4555-8555-555555555555');
  assert.equal('transcript' in view, false);
});

test('request devolve job ativo existente', async () => {
  const active = job({ status: 'TRANSCRIBING' });
  const { service, created } = build(undefined, [job({ id: 'antigo', status: 'DONE', createdAt: new Date('2026-12-05T10:00:00Z') }), active]);
  const view = await service.request(TENANT_B, SONG);
  assert.equal(created.length, 0);
  assert.equal(view.id, active.id);
  assert.equal(view.status, 'TRANSCRIBING');
});

test('request com job ativo de outro áudio (o áudio foi trocado) cria um novo para o áudio atual', async () => {
  const { service, created } = build({ audioUrl: 'https://cdn/novo.mp3', audioDurationSeconds: 200 }, [
    job({ status: 'TRANSCRIBING', audioUrl: 'https://cdn/a.mp3' }),
  ]);
  const view = await service.request(TENANT_B, SONG);
  assert.deepEqual(created, [{ tenantId: TENANT_B, songId: SONG, audioUrl: 'https://cdn/novo.mp3', status: 'QUEUED' }]);
  assert.equal(view.status, 'QUEUED');
});

test('request com só jobs encerrados cria um novo', async () => {
  const { service, created } = build(undefined, [job({ status: 'FAILED', error: 'x' })]);
  await service.request(TENANT_B, SONG);
  assert.equal(created.length, 1);
});

test('request de outro tenant → NotFound', async () => {
  const { service, created } = build();
  await assert.rejects(service.request(TENANT_A, SONG), NotFoundException);
  assert.equal(created.length, 0);
});

test('request sem áudio → BadRequest com a mensagem', async () => {
  const { service } = build({ audioUrl: null, audioDurationSeconds: null });
  await assert.rejects(service.request(TENANT_B, SONG), (e: unknown) => {
    assert.ok(e instanceof BadRequestException);
    assert.equal(e.message, 'A música ainda não tem áudio-guia.');
    return true;
  });
});

test('request acima de 15 min → BadRequest com a mensagem', async () => {
  const { service, created } = build({ audioUrl: 'https://cdn/a.mp3', audioDurationSeconds: 901 });
  await assert.rejects(service.request(TENANT_B, SONG), (e: unknown) => {
    assert.ok(e instanceof BadRequestException);
    assert.equal(e.message, 'Áudio-guia com mais de 15 minutos.');
    return true;
  });
  assert.equal(created.length, 0);
});

test('request com exatamente 15 min é aceito', async () => {
  const { service, created } = build({ audioUrl: 'https://cdn/a.mp3', audioDurationSeconds: 900 });
  await service.request(TENANT_B, SONG);
  assert.equal(created.length, 1);
});

test('request sem transcritor configurado → BadRequest com a mensagem', async () => {
  const { service, created } = build(undefined, [], null);
  assert.equal(service.enabled(), false);
  await assert.rejects(service.request(TENANT_B, SONG), (e: unknown) => {
    assert.ok(e instanceof BadRequestException);
    assert.equal(e.message, 'A sincronização não está configurada neste ambiente.');
    return true;
  });
  assert.equal(created.length, 0);
});

test('latest não vaza transcript', async () => {
  const done = job({ status: 'DONE', matchedSlides: 8, totalSlides: 10, finishedAt: new Date('2026-12-06T10:05:00Z') });
  const { service, jobQueries } = build(undefined, [done]);
  const view = await service.latest(TENANT_B, SONG);
  assert.deepEqual(view, {
    id: done.id,
    status: 'DONE',
    error: null,
    matchedSlides: 8,
    totalSlides: 10,
    createdAt: done.createdAt,
    finishedAt: done.finishedAt,
  });
  assert.deepEqual(jobQueries, [{ tenantId: TENANT_B, songId: SONG }]);
});

test('latest de outro tenant → NotFound; sem job → null', async () => {
  const { service } = build();
  await assert.rejects(service.latest(TENANT_A, SONG), NotFoundException);
  assert.equal(await service.latest(TENANT_B, SONG), null);
});

test('readWorshipSyncConfig: TRANSCRIBER_URL e OPENAI_API_KEY vazios desligam', () => {
  const off = { provider: null, openAiApiKey: null, transcriberUrl: null, transcriberToken: '' };
  assert.deepEqual(readWorshipSyncConfig({}), off);
  assert.deepEqual(readWorshipSyncConfig({ TRANSCRIBER_URL: '  ', OPENAI_API_KEY: ' ' }), off);
  assert.deepEqual(readWorshipSyncConfig({ TRANSCRIBER_URL: ' http://transcriber:8000 ' }), {
    ...off,
    provider: 'self-hosted',
    transcriberUrl: 'http://transcriber:8000',
  });
});
