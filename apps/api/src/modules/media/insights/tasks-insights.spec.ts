import assert from 'node:assert/strict';
import test from 'node:test';
import { type DeliveredRow, deliveredOnTime, type MoveRow, tasksBlock, timeInColumns } from './tasks-insights';

const at = (iso: string) => new Date(iso);
test('no prazo: 23h30 de Brasília no dia do prazo conta; 0h30 do dia seguinte, não', () => {
  const dueDate = at('2026-12-10T00:00:00Z');
  assert.equal(deliveredOnTime({ dueDate, approvedAt: at('2026-12-11T02:30:00Z') }), true);
  assert.equal(deliveredOnTime({ dueDate, approvedAt: at('2026-12-11T03:30:00Z') }), false);
  assert.equal(deliveredOnTime({ dueDate: null, approvedAt: at('2026-12-11T03:30:00Z') }), null);
});
const mv = (fromStatus: string, toStatus: string, iso: string) => ({ taskId: 't', fromStatus, toStatus, createdAt: at(`2026-11-${iso}:00:00Z`) }) as MoveRow;
test('onde o tempo fica: duas passagens por Ajustes somam, e nada depois da aprovação conta', () => {
  const t = { createdAt: at('2026-11-01T12:00:00Z'), approvedAt: at('2026-11-07T12:00:00Z') };
  const moves = [mv('TODO', 'IN_PROGRESS', '02T12'), mv('IN_PROGRESS', 'IN_APPROVAL', '04T12'), mv('IN_APPROVAL', 'CHANGES_REQUESTED', '05T12'),
    mv('CHANGES_REQUESTED', 'IN_APPROVAL', '05T18'), mv('IN_APPROVAL', 'CHANGES_REQUESTED', '06T18'), mv('CHANGES_REQUESTED', 'IN_APPROVAL', '07T06'),
    mv('IN_APPROVAL', 'APPROVED', '07T12'), mv('APPROVED', 'PUBLISHED', '08T12'), mv('PUBLISHED', 'APPROVED', '09T12')];
  const expected = { TODO: 1, IN_PROGRESS: 2, IN_APPROVAL: 2.25, CHANGES_REQUESTED: 0.75 };
  assert.deepEqual(timeInColumns(t, moves), expected);
  assert.deepEqual(timeInColumns(t, [...moves].reverse()), expected); // eventos fora de ordem
  assert.deepEqual(timeInColumns(t, []), { TODO: 6, IN_PROGRESS: 0, IN_APPROVAL: 0, CHANGES_REQUESTED: 0 });
});
const D = (o: Partial<DeliveredRow>): DeliveredRow => ({ id: 'd', createdAt: at('2026-10-01T12:00:00Z'), requestCreatedAt: null, startedAt: null, approvedAt: at('2026-10-02T12:00:00Z'), dueDate: null, approvalRound: 1, pieceTypeId: 'a', assigneeId: 'ana', ...o });
const day = (n: number) => at(`2026-10-${String(n).padStart(2, '0')}T12:00:00Z`);
const DELIVERED = [ // tempo de entrega 4, 6, 2 e 8 dias; produção 2, 5 e 8; no cartão 3, 6, 1 e 8
  D({ requestCreatedAt: day(1), createdAt: day(2), startedAt: day(3), approvedAt: day(5), dueDate: at('2026-10-05T00:00:00Z'), approvalRound: 1 }),
  D({ createdAt: day(10), startedAt: day(11), approvedAt: day(16), dueDate: at('2026-10-15T00:00:00Z'), approvalRound: 2 }),
  D({ requestCreatedAt: day(8), createdAt: day(9), approvedAt: day(10), approvalRound: 0, pieceTypeId: 'b', assigneeId: 'bia' }),
  D({ createdAt: day(20), startedAt: day(20), approvedAt: day(28), dueDate: at('2026-10-30T00:00:00Z'), approvalRound: 3, assigneeId: 'bia' }),
];
test('bloco Demandas bate com o conjunto montado', () => {
  const b = tasksBlock({ delivered: DELIVERED, moves: [], months: ['2026-10'], createdAt: DELIVERED.map((x) => x.createdAt),
    pieceTypes: new Map([['a', 'Arte para redes'], ['b', 'Story']]), people: [{ id: 'bia', name: 'Bia' }, { id: 'caio', name: 'Caio' }, { id: 'ana', name: 'Ana' }],
    open: [{ assigneeId: 'ana', late: true }, { assigneeId: 'ana', late: false }, { assigneeId: null, late: false }] });
  assert.deepEqual([b.delivered.value, b.leadTime, b.productionTime], [4, { n: 4, avgDays: 5, medianDays: 5 }, { n: 3, avgDays: 5, medianDays: 5 }]);
  assert.deepEqual(b.onTime, { n: 3, count: 2, rate: 0.67 });
  assert.deepEqual(b.byPieceType, [
    { pieceTypeId: 'a', name: 'Arte para redes', delivered: 3, avgDays: 6, onTimeRate: 0.67, avgRounds: 2 },
    { pieceTypeId: 'b', name: 'Story', delivered: 1, avgDays: null, onTimeRate: null, avgRounds: null },
  ]);
  assert.deepEqual(b.byAssignee, [ // ordem alfabética, sem classificação
    { userId: 'ana', name: 'Ana', openNow: 2, lateNow: 1, delivered: 2 }, { userId: 'bia', name: 'Bia', openNow: 0, lateNow: 0, delivered: 2 }, { userId: 'caio', name: 'Caio', openNow: 0, lateNow: 0, delivered: 0 },
  ]);
  assert.deepEqual(b.monthly, [{ month: '2026-10', created: 4, delivered: 4 }]);
  assert.deepEqual(b.timeInColumn.map((c) => [c.status, c.avgDays]), [['TODO', 4.5], ['IN_PROGRESS', 0], ['IN_APPROVAL', 0], ['CHANGES_REQUESTED', 0]]);
});
test('sem entregas: zeros e null', () => {
  const b = tasksBlock({ delivered: [], moves: [], months: ['2026-10'], createdAt: [], pieceTypes: new Map(), people: [], open: [] });
  assert.deepEqual([b.delivered.value, b.leadTime.avgDays, b.onTime.rate, b.timeInColumn[0].avgDays, b.byPieceType], [0, null, null, null, []]);
});
