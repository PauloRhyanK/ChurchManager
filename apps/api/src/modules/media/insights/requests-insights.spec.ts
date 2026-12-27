import assert from 'node:assert/strict';
import test from 'node:test';
import { requestsBlock, type RequestRow } from './requests-insights';

const ARTE = { pieceTypeId: 'arte', pieceTypeName: 'Arte para redes' };
const VIDEO = { pieceTypeId: 'video', pieceTypeName: 'Vídeo / reels' };
const STORY = { pieceTypeId: 'story', pieceTypeName: 'Story' };
const at = (iso: string) => new Date(iso);
const R = (o: Partial<RequestRow> & { createdAt: Date }): RequestRow => ({ id: 'r', origin: 'PUBLIC_FORM', status: 'RECEIVED', urgent: false, ministryId: null, ministryOther: null, triagedAt: null, items: [ARTE], ...o });
const ROWS = [
  R({ status: 'ACCEPTED', urgent: true, ministryId: 'm1', createdAt: at('2026-10-05T12:00:00Z'), triagedAt: at('2026-10-06T12:00:00Z'), items: [ARTE, VIDEO] }),
  R({ status: 'ACCEPTED', ministryId: 'm1', createdAt: at('2026-10-20T12:00:00Z'), triagedAt: at('2026-10-22T12:00:00Z') }),
  R({ origin: 'PANEL', status: 'REJECTED', ministryOther: 'Coral visitante', createdAt: at('2026-11-03T12:00:00Z'), triagedAt: at('2026-11-09T12:00:00Z'), items: [STORY] }),
  R({ createdAt: at('2026-11-01T01:00:00Z') }), // 22h de 31/10 em Brasília: conta em outubro
  R({ status: 'NEEDS_INFO', urgent: true, ministryId: 'm1', createdAt: at('2026-11-15T12:00:00Z') }),
];
test('bloco Pedidos bate com o conjunto montado', () => {
  const b = requestsBlock(ROWS, new Map([['m1', 'Jovens']]), ['2026-10', '2026-11']);
  assert.deepEqual(b.received, { value: 5, publicForm: 4, panel: 1 });
  assert.deepEqual(b.byStatus, { accepted: 2, rejected: 1, canceled: 0, inbox: 2 });
  assert.deepEqual([b.urgent, b.triageTime], [{ count: 2, rate: 0.4 }, { n: 3, avgDays: 3, medianDays: 2 }]);
  assert.deepEqual(b.byMinistry, [
    { ministryId: 'm1', name: 'Jovens', received: 3, accepted: 2, urgent: 2, pieces: 4 },
    { ministryId: null, name: 'Outros', received: 1, accepted: 0, urgent: 0, pieces: 1 },
    { ministryId: null, name: 'Sem ministério', received: 1, accepted: 0, urgent: 0, pieces: 1 },
  ]);
  assert.deepEqual(b.byPieceType.map((p) => [p.name, p.pieces]), [['Arte para redes', 4], ['Story', 1], ['Vídeo / reels', 1]]);
  assert.deepEqual(b.monthly, [{ month: '2026-10', received: 3 }, { month: '2026-11', received: 2 }]);
});
test('sem pedidos: zeros e null, nunca NaN', () => {
  const b = requestsBlock([], new Map(), ['2026-10']);
  assert.deepEqual([b.received.value, b.urgent.rate, b.triageTime.avgDays, b.byMinistry, b.monthly], [0, null, null, [], [{ month: '2026-10', received: 0 }]]);
});
