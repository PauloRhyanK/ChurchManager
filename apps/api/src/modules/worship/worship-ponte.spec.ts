import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { WorshipPonteService, toPonteSong } from './worship-ponte.service';
import type { WorshipRow } from './worship-document';

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SERVICE_B = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
/** Item sem ações montadas (culto montado, 20/12/2026): `acoes` nula e a versão do JSON "null". */
const SEM_ACOES = { acoes: null, acoesVersao: createHash('sha1').update('null').digest('hex').slice(0, 12) };

const ROWS: WorshipRow[] = [
  { id: 'a', type: 'cue', target: 'VOCAL', text: 'solo', part: { kind: 'VERSE', mood: 'WORSHIP' }, time: 14.2 },
  { id: 'b', type: 'lyric', text: 'Antes do sol nascer' },
  { id: 'c', type: 'lyric', text: 'És a luz da manhã', part: { kind: 'CHORUS', mood: 'CELEBRATION' }, time: 44 },
];
const SONG = {
  id: 's1', tenantId: TENANT_B, title: 'Luz da Manhã', artist: null, musicalKey: 'Sol', bpm: 72, timeSignature: '4/4',
  holyricsId: '1741522267781', rows: ROWS, status: 'READY', audioUrl: 'https://cdn/a.mp3', audioFileName: 'a.mp3',
  audioDurationSeconds: 252.4, audioSizeBytes: 10, readyAt: new Date('2026-11-20T10:00:00Z'),
  createdAt: new Date('2026-11-19T10:00:00Z'), updatedAt: new Date('2026-11-20T10:00:00Z'),
};

const PONTE_SERMON = {
  title: 'A luz', preacherName: 'Pr. João', estimatedMinutes: 35, slideCount: 2, version: '0123456789abcdef',
  slides: [
    { index: 0, kind: 'VERSE', title: 'A luz', text: 'Eu sou a luz do mundo', reference: 'João 8:12',
      imageUrl: 'https://cdn/tenants/b/sermons/d/0123456789abcdef.png', width: 1920, height: 1080 },
    { index: 1, kind: 'POINT', title: '1. A luz chama', text: '1. A luz chama', reference: null, imageUrl: null, width: null, height: null },
  ],
};

function build(options: { keys?: Record<string, string>; lastUsedAt?: Date | null } = {}) {
  const writes: string[] = [];
  const keys = new Map(Object.entries(options.keys ?? {}));
  const slugs: Record<string, string> = { a: TENANT_A, b: TENANT_B };
  const service = {
    id: SERVICE_B, tenantId: TENANT_B, date: new Date('2026-11-22T00:00:00.000Z'), startTime: '19:00', name: 'Domingo',
    templateId: null, updatedAt: new Date('2026-11-20T10:00:00Z'),
    // Roteiro intercalado: a música é um item, entre os momentos.
    moments: [
      { id: 'm1', name: 'Abertura', kind: 'GENERIC', durationMinutes: 3, sortOrder: 0, songId: null, song: null },
      { id: 'm2', name: 'Luz da Manhã', kind: 'SONG', durationMinutes: 5, sortOrder: 1, songId: 's1', song: SONG },
      { id: 'm3', name: 'Música', kind: 'SONG', durationMinutes: 4, sortOrder: 2, songId: null, song: null },
      { id: 'm4', name: 'Palavra', kind: 'SERMON', durationMinutes: 40, sortOrder: 3, songId: null, song: null },
    ],
  };
  const keyRow = (tenantId: string) =>
    keys.has(tenantId)
      ? { id: `k-${tenantId}`, tenantId, keyHash: keys.get(tenantId), keyHint: 'abcd', createdAt: new Date(), lastUsedAt: options.lastUsedAt ?? null }
      : null;
  const prisma = {
    worshipSettings: { findUnique: async () => null },
    tenant: {
      findUnique: async ({ where }: { where: { slug?: string; id?: string } }) => {
        const id = where.id ?? slugs[where.slug ?? ''];
        return id ? { id, slug: where.slug ?? 'b', worshipPonteKey: keyRow(id) } : null;
      },
    },
    worshipPonteKey: {
      findUnique: async ({ where }: { where: { tenantId: string } }) => keyRow(where.tenantId),
      upsert: async ({ where, create }: { where: { tenantId: string }; create: { keyHash: string } }) => {
        writes.push('upsert');
        keys.set(where.tenantId, create.keyHash);
      },
      update: async () => {
        writes.push('lastUsed');
      },
      deleteMany: async ({ where }: { where: { tenantId: string } }) => {
        writes.push('delete');
        keys.delete(where.tenantId);
      },
    },
    worshipService: {
      findMany: async ({ where }: { where: { tenantId: string; date: { gte: Date; lt: Date } } }) => {
        if (where.tenantId !== TENANT_B) return [];
        const outro = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', date: service.date, startTime: '09:00', name: 'Manhã' };
        return [outro, service]
          .filter((s) => s.date >= where.date.gte && s.date < where.date.lt)
          .map((s) => ({ id: s.id, date: s.date, startTime: s.startTime, name: s.name }));
      },
      findFirst: async ({ where }: { where: { tenantId: string; id?: string; date?: { gte: Date } } }) => {
        if (where.tenantId !== TENANT_B) return null;
        if (where.id && where.id !== SERVICE_B) return null;
        if (where.date && service.date < where.date.gte) return null;
        return service;
      },
    },
  };
  const deliveries = {
    forPonte: async (tenantId: string, serviceId: string) =>
      tenantId === TENANT_B && serviceId === SERVICE_B ? PONTE_SERMON : null,
  };
  return { svc: new WorshipPonteService(prisma as never, deliveries as never), writes, keys };
}

test('gerar a chave: devolve a chave uma vez, guarda só o hash, e a anterior deixa de valer', async () => {
  const { svc, keys } = build();
  const first = await svc.generateKey(TENANT_B);
  assert.match(first.key, /^ponte_[A-Za-z0-9_-]{43}$/);
  assert.equal(keys.get(TENANT_B), sha(first.key));
  assert.equal(first.active, true);
  assert.equal(first.path, '/public/tenants/b/worship/services/next');
  assert.equal(await svc.authorize('b', first.key), TENANT_B);

  const second = await svc.generateKey(TENANT_B);
  assert.notEqual(second.key, first.key);
  await assert.rejects(svc.authorize('b', first.key), UnauthorizedException);
  assert.equal(JSON.stringify(await svc.keyStatus(TENANT_B)).includes(second.key), false, 'a situação nunca devolve a chave');
});

test('chave errada, ausente, de outra igreja, revogada ou igreja inexistente: sempre 401', async () => {
  const key = 'ponte_' + 'x'.repeat(43);
  const { svc } = build({ keys: { [TENANT_B]: sha(key) } });
  for (const [slug, received] of [
    ['b', undefined],
    ['b', ''],
    ['b', 'ponte_' + 'y'.repeat(43)],
    ['b', key.slice(6)],
    ['b', ['a', 'b']],
    ['b', key + 'x'.repeat(300)],
    ['a', key],
    ['nao-existe', key],
  ] as const) {
    await assert.rejects(svc.authorize(slug, received), UnauthorizedException);
  }
  assert.equal(await svc.authorize('b', key), TENANT_B);
  await svc.revokeKey(TENANT_B);
  await assert.rejects(svc.authorize('b', key), UnauthorizedException);
});

test('"último acesso" não é regravado a cada consulta', async () => {
  const key = 'ponte_' + 'x'.repeat(43);
  const recent = build({ keys: { [TENANT_B]: sha(key) }, lastUsedAt: new Date() });
  await recent.svc.authorize('b', key);
  assert.deepEqual(recent.writes, []);
  const old = build({ keys: { [TENANT_B]: sha(key) }, lastUsedAt: new Date(Date.now() - 10 * 60 * 1000) });
  await old.svc.authorize('b', key);
  assert.deepEqual(old.writes, ['lastUsed']);
});

test('próximo culto: formato do contrato, com versão estável', async () => {
  const { svc } = build();
  const out = await svc.nextService(TENANT_B, new Date('2026-11-22T21:00:00Z'));
  assert.equal(out.service?.date, '2026-11-22');
  // Campos de antes, sem mudar de nome nem de forma.
  assert.deepEqual(out.service?.moments, [
    { name: 'Abertura', kind: 'GENERIC', startsAt: '19:00', durationMinutes: 3 },
    { name: 'Luz da Manhã', kind: 'SONG', startsAt: '19:03', durationMinutes: 4 },
    { name: 'Música', kind: 'SONG', startsAt: '19:07', durationMinutes: 4 },
    { name: 'Palavra', kind: 'SERMON', startsAt: '19:11', durationMinutes: 40 },
  ]);
  assert.equal(out.service?.endsAt, '19:51');
  assert.equal(out.songs.length, 1);
  // O roteiro, acrescentado: a ordem do culto inteiro.
  assert.deepEqual(out.roteiro, [
    { ordem: 1, tipo: 'momento', id: 'm1', nome: 'Abertura', inicio: '19:00', duracaoMin: 3, momento: { kind: 'GENERIC' }, ...SEM_ACOES },
    {
      ordem: 2, tipo: 'musica', id: 'm2', nome: 'Luz da Manhã', inicio: '19:03', duracaoMin: 4,
      musica: {
        id: 's1', titulo: 'Luz da Manhã', tom: 'Sol', bpm: 72, clima: 'CELEBRATION', holyricsId: '1741522267781',
        audioUrl: 'https://cdn/a.mp3', duracaoSeg: 252.4,
        partes: [
          { indice: 0, nome: 'Verso 1', kind: 'VERSE', inicioSeg: 14.2, fimSeg: 44 },
          { indice: 1, nome: 'Refrão', kind: 'CHORUS', inicioSeg: 44, fimSeg: 252.4 },
        ],
      },
      ...SEM_ACOES,
    },
    { ordem: 3, tipo: 'musica', id: 'm3', nome: 'Música', inicio: '19:07', duracaoMin: 4, musica: null, ...SEM_ACOES },
    {
      ordem: 4, tipo: 'momento', id: 'm4', nome: 'Palavra', inicio: '19:11', duracaoMin: 40,
      momento: { kind: 'SERMON', palavra: { titulo: 'A luz', pregador: 'Pr. João' } },
      ...SEM_ACOES,
    },
  ]);
  // A palavra: os campos de sempre continuam; `version` e `slides` são acréscimos.
  assert.deepEqual(out.sermon, PONTE_SERMON);
  for (const key of ['title', 'preacherName', 'estimatedMinutes', 'slideCount']) assert.ok(key in out.sermon!, key);
  const song = out.songs[0];
  assert.equal(song.status, 'READY');
  assert.equal(song.holyricsId, '1741522267781');
  assert.deepEqual(song.audio, { url: 'https://cdn/a.mp3', fileName: 'a.mp3', durationSeconds: 252.4, sizeBytes: 10 });
  assert.deepEqual(song.parts, [
    { index: 0, kind: 'VERSE', name: 'Verso 1', mood: 'WORSHIP', time: 14.2, firstSlide: 0, slideCount: 1 },
    { index: 1, kind: 'CHORUS', name: 'Refrão', mood: 'CELEBRATION', time: 44, firstSlide: 1, slideCount: 1 },
  ]);
  // Sem ajuste salvo, vale a antecipação padrão (0,3 s).
  assert.equal(song.slideLeadSeconds, 0.3);
  assert.deepEqual(song.slides[0], {
    index: 0, part: 0, time: 13.9, markedTime: 14.2, lines: ['ANTES DO SOL NASCER'], cues: [{ target: 'VOCAL', text: 'solo' }],
  });
  assert.equal(song.holyricsText, '//Vocal: solo\nANTES DO SOL NASCER\n\nÉS A LUZ DA MANHÃ');
  assert.equal('rows' in song, false);
  assert.equal('rawLyrics' in song, false);
  assert.equal('tenantId' in song, false);
  assert.match(out.version, /^[0-9a-f]{12}$/);
  assert.equal((await svc.nextService(TENANT_B, new Date('2026-11-22T21:00:00Z'))).version, out.version);
});

test('"hoje" é o dia em São Paulo: às 23h de domingo o culto de domingo ainda é o próximo', async () => {
  const { svc } = build();
  // 02:30 UTC de segunda = 23:30 de domingo em São Paulo.
  assert.equal((await svc.nextService(TENANT_B, new Date('2026-11-23T02:30:00Z'))).service?.id, SERVICE_B);
  const depois = await svc.nextService(TENANT_B, new Date('2026-11-23T12:00:00Z'));
  assert.deepEqual(depois, { version: 'vazio', service: null, sermon: null, songs: [], roteiro: [] });
});

test('culto por id: de outra igreja responde 404', async () => {
  const { svc } = build();
  assert.equal((await svc.serviceById(TENANT_B, SERVICE_B)).service.id, SERVICE_B);
  await assert.rejects(svc.serviceById(TENANT_A, SERVICE_B), NotFoundException);
});

test('música que não está pronta vai com o que tiver (tempo nulo onde falta)', () => {
  const rows = ROWS.map((r) => (r.id === 'c' ? { ...r, time: null } : r));
  const out = toPonteSong({ ...SONG, rows, readyAt: null, holyricsId: null } as never);
  assert.equal(out.status, 'NEEDS_TIMING');
  assert.equal(out.slides[1].time, null);
  assert.equal(out.parts[1].time, null);
  assert.equal(out.holyricsId, null);
});

test('antecipação: o slide vai para a Ponte já adiantado, com o tempo marcado ao lado', () => {
  const out = toPonteSong({ ...SONG } as never, 0.3);
  assert.equal(out.slideLeadSeconds, 0.3);
  assert.equal(out.slides[0].time, 13.9);
  assert.equal(out.slides[0].markedTime, 14.2);
  assert.equal(out.slides[1].time, 43.7);
  // A parte (luz) continua no tempo marcado.
  assert.equal(out.parts[1].time, 44);
  // Nunca antes do começo do áudio.
  const zero = toPonteSong({ ...SONG, rows: ROWS.map((r) => (r.id === 'a' ? { ...r, time: 0.1 } : r)) } as never, 0.3);
  assert.equal(zero.slides[0].time, 0);
});

test('lista os cultos dos próximos dias para a Ponte escolher (inclusive o segundo do dia)', async () => {
  const { svc } = build();
  const out = await svc.upcomingServices(TENANT_B, 7, new Date('2026-11-22T12:00:00Z'));
  assert.deepEqual(out.services.map((s) => [s.name, s.startTime, s.date]), [['Manhã', '09:00', '2026-11-22'], ['Domingo', '19:00', '2026-11-22']]);
  assert.equal(JSON.stringify(out).includes('moments'), false, 'só id, data, hora e nome');
  assert.deepEqual((await svc.upcomingServices(TENANT_A, 7, new Date('2026-11-22T12:00:00Z'))).services, [], 'só da própria igreja');
  assert.deepEqual((await svc.upcomingServices(TENANT_B, 7, new Date('2026-11-24T12:00:00Z'))).services, [], 'só de hoje em diante');
  assert.equal((await svc.upcomingServices(TENANT_B, 999, new Date('2026-11-22T12:00:00Z'))).services.length, 2, 'dias limitado a 60');
});
