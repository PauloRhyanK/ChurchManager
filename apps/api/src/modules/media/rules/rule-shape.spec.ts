import assert from 'node:assert/strict';
import test from 'node:test';
import { UnprocessableEntityException } from '@nestjs/common';
import { messages } from '../settings/testing';
import { CreateRuleDto, UpdateRuleDto } from './dto/rule.dto';
import { fromRuleShape, mergeRule, type RuleInput, toRuleShape } from './rule-shape';

const U = '7c6b5a4f-3e2d-4c1b-8a0f-9e8d7c6b5a4f';
const PT = '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b';
const is422 = (e: unknown) => e instanceof UnprocessableEntityException;
const VALID = [
  { trigger: 'TASK_CREATED', action: 'ASSIGN', assignUserId: U },
  { trigger: 'TASK_CREATED', action: 'ADD_CHECKLIST', checklistItems: ['Legenda'] },
  { trigger: 'TASK_CREATED', action: 'NOTIFY', notifyTo: ['COORDINATION'] },
  { trigger: 'TASK_MOVED', toStatus: 'IN_PROGRESS', action: 'ASSIGN', assignUserId: U },
  { trigger: 'TASK_MOVED', toStatus: 'APPROVED', action: 'ADD_CHECKLIST', checklistItems: ['Agendar'] },
  { trigger: 'TASK_MOVED', toStatus: 'PUBLISHED', action: 'NOTIFY', notifyTo: ['REQUESTER'] },
  { trigger: 'TASK_STALE', staleStatus: 'IN_PROGRESS', days: 5, action: 'NOTIFY', notifyTo: ['ASSIGNEE', 'COORDINATION'] },
  { trigger: 'PUBLISH_DATE', daysBefore: 0, action: 'NOTIFY', notifyTo: ['ASSIGNEE'] },
] as const;
const TIME = [
  { trigger: 'TASK_STALE', staleStatus: 'TODO', days: 2 },
  { trigger: 'PUBLISH_DATE', daysBefore: 0 },
] as const;
const shape = (body: object) => toRuleShape({ name: 'R', ...body } as RuleInput);

test('cada par de gatilho e ação que vale é aceito e vira os três JSON do modelo', () => {
  for (const body of VALID) assert.equal(shape(body).action, body.action);
  const s = shape({ ...VALID[0], pieceTypeIds: [PT], overwrite: false });
  assert.deepEqual(
    [s.triggerParams, s.conditions, s.actionParams, s.active],
    [{}, { pieceTypeIds: [PT] }, { userId: U, overwrite: false }, true],
  );
  assert.deepEqual(
    [shape(VALID[6]).triggerParams, shape(VALID[6]).actionParams],
    [{ status: 'IN_PROGRESS', days: 5 }, { to: ['ASSIGNEE', 'COORDINATION'] }],
  );
});

test('par que não vale responde 422', () => {
  for (const t of TIME) {
    assert.throws(() => shape({ ...t, action: 'ASSIGN', assignUserId: U }), is422);
    assert.throws(() => shape({ ...t, action: 'ADD_CHECKLIST', checklistItems: ['x'] }), is422);
  }
  assert.throws(() => shape({ ...VALID[0], days: 5 }), is422); // campo de outro gatilho
  assert.throws(() => shape({ ...VALID[0], daysBefore: 0 }), is422); // zero também é campo enviado
  assert.throws(() => shape({ trigger: 'TASK_MOVED', action: 'NOTIFY', notifyTo: ['TEAM'] }), is422); // sem coluna
  assert.throws(() => shape({ trigger: 'TASK_CREATED', action: 'NOTIFY' }), is422); // sem destino
  for (const t of [{ trigger: 'TASK_MOVED', toStatus: 'IN_PROGRESS' }, { trigger: 'TASK_CREATED' }, ...TIME]) {
    assert.throws(() => shape({ ...t, action: 'NOTIFY', notifyTo: ['REQUESTER'] }), is422);
  }
});

test('ida e volta não perde campo; trocar o gatilho ou a ação larga os campos do antigo', () => {
  for (const body of VALID) {
    const s = shape(body);
    assert.deepEqual(toRuleShape(fromRuleShape(s as never)), s);
  }
  const stale = fromRuleShape(shape(VALID[6]) as never);
  const moved = toRuleShape(mergeRule(stale, { trigger: 'TASK_MOVED', toStatus: 'APPROVED' }));
  assert.deepEqual(moved.triggerParams, { toStatus: 'APPROVED' });
  const assigned = toRuleShape(mergeRule(fromRuleShape(shape(VALID[2]) as never), { action: 'ASSIGN', assignUserId: U }));
  assert.deepEqual(assigned.actionParams, { userId: U, overwrite: false });
});

test('limites do corpo respondem 400 pelo ValidationPipe', async () => {
  const base = { name: 'R', trigger: 'TASK_STALE', staleStatus: 'TODO', days: 5, action: 'NOTIFY', notifyTo: ['TEAM'] };
  assert.equal(await messages(CreateRuleDto, base), null);
  for (const bad of [
    { days: 1 },
    { days: 61 },
    { daysBefore: 8 },
    { staleStatus: 'IN_APPROVAL' },
    { toStatus: 'CANCELED' },
    { name: ' ' },
    { name: 'x'.repeat(121) },
    { message: 'x'.repeat(501) },
    { checklistItems: Array.from({ length: 11 }, (_, i) => `item ${i}`) },
    { checklistItems: ['  '] },
    { notifyEmails: ['não é e-mail'] },
    { notifyEmails: [1, 2, 3, 4, 5, 6].map((n) => `p${n}@exemplo.org`) },
    { tenantId: PT },
  ]) {
    assert.ok(await messages(CreateRuleDto, { ...base, ...bad }), JSON.stringify(bad));
  }
  assert.equal(await messages(UpdateRuleDto, { active: false }), null);
  assert.ok(await messages(UpdateRuleDto, { name: null }));
});
