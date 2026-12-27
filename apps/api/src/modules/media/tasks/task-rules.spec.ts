import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { MediaTaskStatus } from '@prisma/client';
import { canTouchTask, taskPermissions, visibleTasksWhere } from './task-access';
import { dueState, dueStateWhere, inNotifyWindow, saoPauloDay } from './task-due-state';
import { positionBetween, renumbered } from './task-position';
import { resolveMove } from './task-transitions';

const team = { canView: true, isTeam: true, isAdmin: false, isPhotos: false };
const viewer = { ...team, isTeam: false };
const coord = { ...viewer, isAdmin: true };
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

const mv = (from: MediaTaskStatus, to: MediaTaskStatus, a: typeof team, extra: object = {}) =>
  resolveMove({ from, to, perms: taskPermissions(a, 'u1', { assigneeId: 'u1' }), hasApprovers: true, ...extra });

test('VIEW só vê e mexe na própria demanda', () => {
  assert.deepEqual(
    [canTouchTask(viewer, 'u1', { assigneeId: 'u1' }), canTouchTask(viewer, 'u1', { assigneeId: 'u2' })],
    [true, false],
  );
  assert.deepEqual([visibleTasksWhere(viewer, 'u1'), visibleTasksWhere(team, 'u1')], [{ assigneeId: 'u1' }, {}]);
  assert.deepEqual(taskPermissions(viewer, 'u1', { assigneeId: 'u1' }), { canAct: true, canEdit: false, canAdmin: false });
});

test('tabela de movimentos: a equipe não força; a coordenação força com motivo', () => {
  assert.deepEqual(
    [
      mv('TODO', 'IN_PROGRESS', viewer),
      mv('TODO', 'TODO', viewer),
      mv('APPROVED', 'PUBLISHED', team),
      mv('PUBLISHED', 'APPROVED', coord),
    ],
    ['NORMAL', 'REORDER', 'NORMAL', 'UNPUBLISH'],
  );
  // tipo com aprovadores
  for (const to of ['IN_APPROVAL', 'APPROVED'] as const) assert.throws(() => mv('IN_PROGRESS', to, team), ConflictException);
  assert.equal(mv('IN_PROGRESS', 'APPROVED', team, { hasApprovers: false }), 'NORMAL');
  assert.throws(() => mv('IN_PROGRESS', 'IN_APPROVAL', coord), BadRequestException); // à força, sem motivo
  assert.equal(mv('IN_PROGRESS', 'IN_APPROVAL', coord, { reason: 'aprovado em reunião' }), 'FORCED');
  assert.throws(() => mv('CANCELED', 'APPROVED', coord, { reason: 'x' }), ConflictException);
});

test('ordem: pontas, ponto médio e falta de espaço', () => {
  const p = positionBetween;
  assert.deepEqual([p(null, null), p(3000, null), p(null, 1000), p(1000, 2000), p(1000, 1001)], [1000, 4000, 0, 1500, null]);
  assert.deepEqual(renumbered(['b', 'a']), [{ id: 'b', position: 1000 }, { id: 'a', position: 2000 }]);
});

test('prazo e janela no dia de Brasília, não no de UTC', () => {
  const today = saoPauloDay(new Date('2026-12-24T01:30:00Z')); // 22h30 de 23/12
  assert.deepEqual(
    ['2026-12-26', '2026-12-25', '2026-12-23', '2026-12-22'].map((d) => dueState(day(d), 'TODO', today)),
    ['ON_TIME', 'DUE_SOON', 'DUE_SOON', 'LATE'],
  );
  assert.equal(dueState(day('2026-12-01'), 'APPROVED', today), 'NONE');
  // 7h59, 8h, 20h
  assert.deepEqual(
    ['10:59', '11:00', '23:00'].map((h) => inNotifyWindow(new Date(`2026-12-23T${h}:00Z`))),
    [false, true, false],
  );
  assert.deepEqual(dueStateWhere('LATE', today).dueDate, { lt: day('2026-12-23') });
});
