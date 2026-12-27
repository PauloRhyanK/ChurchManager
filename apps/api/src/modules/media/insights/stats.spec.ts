import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { resolvePeriod } from './period';
import { daysBetween, rate, summarize } from './stats';

test('período: padrão, comparação e limites (367 dias responde 400)', () => {
  const p = resolvePeriod({ compare: true }, '2026-12-20');
  assert.deepEqual([p.period, p.previous], [{ from: '2026-09-21', to: '2026-12-20', days: 91 }, { from: '2026-06-22', to: '2026-09-20' }]);
  assert.deepEqual([p.range.gte.toISOString(), p.range.lt.toISOString()], ['2026-09-21T03:00:00.000Z', '2026-12-21T03:00:00.000Z']);
  assert.equal(resolvePeriod({}, '2026-12-20').previous, null);
  assert.equal(resolvePeriod({ from: '2026-01-01', to: '2027-01-01' }, '2027-01-01').period.days, 366);
  const is400 = (e: unknown) => e instanceof BadRequestException;
  assert.throws(() => resolvePeriod({ from: '2026-01-01', to: '2027-01-02' }, '2027-01-02'), is400);
  assert.throws(() => resolvePeriod({ from: '2026-12-20', to: '2026-12-01' }, '2026-12-20'), is400);
});
test('com durações conhecidas, média e mediana saem exatas; com 2 casos, null', () => {
  assert.deepEqual(summarize([1, 2, 3, 10]), { n: 4, avg: 4, median: 2.5 });
  assert.deepEqual(summarize([2, 4, 6]), { n: 3, avg: 4, median: 4 });
  assert.deepEqual(summarize([2, 4]), { n: 2, avg: null, median: null });
  assert.deepEqual([rate(36, 45), rate(0, 0)], [0.8, null]);
  assert.equal(daysBetween(new Date('2026-12-02T00:00:00Z'), new Date('2026-12-01T00:00:00Z')), 0);
});
