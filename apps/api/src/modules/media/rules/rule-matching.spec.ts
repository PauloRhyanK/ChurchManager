import assert from 'node:assert/strict';
import test from 'node:test';
import { inNotifyWindow } from '../tasks/task-due-state';
import { enteredAt, isStale, matchesConditions, publishDue, publishKey, staleKey } from './rule-matching';

test('filtros: todos os preenchidos têm de bater; em canais basta um', () => {
  const task = { pieceTypeId: 'arte', channels: ['INSTAGRAM' as const, 'PRINT' as const], ministryId: null, urgent: false };
  assert.equal(matchesConditions({}, task), true);
  assert.equal(matchesConditions({ pieceTypeIds: ['video', 'arte'], channels: ['SITE', 'PRINT'] }, task), true);
  assert.equal(matchesConditions({ pieceTypeIds: ['arte'], channels: ['SITE'] }, task), false);
  assert.equal(matchesConditions({ ministryIds: ['m1'] }, task), false);
  assert.equal(matchesConditions({ urgentOnly: true }, task), false);
  assert.equal(matchesConditions({ urgentOnly: true }, { ...task, urgent: true }), true);
});

test('parada conta da última mudança de coluna; sem nenhuma, da criação', () => {
  const created = new Date('2026-12-01T12:00:00Z');
  assert.equal(enteredAt({ createdAt: created }, []).toISOString(), '2026-12-01T12:00:00.000Z');
  const entered = enteredAt({ createdAt: created }, [
    { fromStatus: 'TODO', toStatus: 'IN_PROGRESS', createdAt: new Date('2026-12-10T15:00:00Z') },
    { fromStatus: null, toStatus: null, createdAt: new Date('2026-12-12T15:00:00Z') },
  ]);
  assert.deepEqual(
    [isStale(entered, 5, new Date('2026-12-15T14:59:00Z')), isStale(entered, 5, new Date('2026-12-15T15:00:00Z'))],
    [false, true],
  );
  assert.equal(staleKey('t1', entered), 'stale:t1:2026-12-10T15:00:00.000Z');
});

test('data de publicação vale de daysBefore dias antes até 7 dias depois; envio só entre 8h e 20h de Brasília', () => {
  const d = new Date('2026-12-24T00:00:00Z');
  assert.deepEqual(['2026-12-21', '2026-12-22', '2026-12-31', '2027-01-01'].map((t) => publishDue(d, 2, t)), [false, true, true, false]);
  assert.equal(publishKey('t1', d), 'publish:t1:2026-12-24');
  assert.deepEqual(
    ['T10:59:59Z', 'T11:00:00Z', 'T22:59:59Z', 'T23:00:00Z'].map((t) => inNotifyWindow(new Date(`2026-12-21${t}`))),
    [false, true, true, false],
  );
});
