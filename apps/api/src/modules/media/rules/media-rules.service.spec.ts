import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { check, member, newRow, OTHER_TENANT, PIECE_TYPE_IDS, TENANT } from '../settings/testing';
import { ana, bia, coord } from '../tasks/testing';
import type { CreateRuleDto } from './dto/rule.dto';
import { MediaRulesController } from './media-rules.controller';
import { type RuleWorld, ruleWorld } from './testing';

const is422 = (e: unknown) => e instanceof UnprocessableEntityException;
const is404 = (e: unknown) => e instanceof NotFoundException;
const NOTIFY = { name: 'Avisar', trigger: 'TASK_CREATED', action: 'NOTIFY', notifyTo: ['COORDINATION'] } as CreateRuleDto;
const ASSIGN = { name: 'Vai para a Ana', trigger: 'TASK_CREATED', action: 'ASSIGN', assignUserId: 'ana' } as CreateRuleDto;
const coordB = member({ MEDIA_ADMIN: 'EDIT' }, OTHER_TENANT.id, 'bia');

let w: RuleWorld;
beforeEach(() => (w = ruleWorld()));

test('cria no fim da lista, com autor e auditoria; a 31ª regra responde 422', async () => {
  const first = await w.rules.create(coord, { ...ASSIGN, pieceTypeIds: [PIECE_TYPE_IDS[0]] });
  assert.deepEqual(
    [first.sortOrder, first.assignUser, first.pieceTypes, first.active, first.runsLast30Days, first.lastRunAt],
    [1000, { id: 'ana', name: 'Ana de Teste', inTeam: true }, [{ id: PIECE_TYPE_IDS[0], name: 'Arte para redes', active: true }], true, 0, null],
  );
  assert.deepEqual([w.audit[0].entityType, w.audit[0].action, w.audit[0].actor?.id], ['MediaRule', 'CREATE', 'coord']);
  for (let i = 1; i < 30; i++) w.rule({ trigger: 'TASK_CREATED', action: 'NOTIFY', actionParams: { to: ['TEAM'] } });
  await assert.rejects(w.rules.create(coord, NOTIFY), is422);
  assert.equal((await w.rules.create(coordB, { ...NOTIFY })).sortOrder, 1000); // o limite é por igreja
});

test('pessoa fora da equipe, tipo de peça ou ministério de outra igreja: 422', async () => {
  const type = newRow('mediaPieceType', { tenantId: OTHER_TENANT.id, name: 'Outra' });
  const ministry = newRow('ministry', { tenantId: OTHER_TENANT.id, name: 'Outro' });
  w.rows.mediaPieceType.push(type);
  w.rows.ministry.push(ministry);
  await assert.rejects(w.rules.create(coord, { ...ASSIGN, assignUserId: 'bia' }), is422);
  await assert.rejects(w.rules.create(coord, { ...NOTIFY, pieceTypeIds: [type.id] }), is422);
  await assert.rejects(w.rules.create(coord, { ...NOTIFY, ministryIds: [ministry.id] }), is422);
  assert.equal(w.rows.mediaRule.length, 0);
});

test('uma igreja não vê, não altera, não apaga nem ordena regra de outra', async () => {
  const mine = await w.rules.create(coord, NOTIFY);
  assert.deepEqual(await w.rules.list(OTHER_TENANT.id), []);
  await assert.rejects(w.rules.update(coordB, mine.id, { active: false }), is404);
  await assert.rejects(w.rules.remove(coordB, mine.id), is404);
  await assert.rejects(w.rules.reorder(coordB, [mine.id]), is422);
  w.rows.mediaRuleRun.push(newRow('mediaRuleRun', { tenantId: TENANT.id, ruleId: mine.id, taskId: 't', dedupeKey: 'k', outcome: 'APPLIED' }));
  assert.equal((await w.rules.runs(OTHER_TENANT.id, { page: 1, limit: 20, ruleId: mine.id })).total, 0);
  assert.equal(w.rows.mediaRule[0].active, true);
});

test('editar: junta o que veio, religar limpa o motivo, e regra sem pessoa ainda pode ser desligada', async () => {
  const { id } = await w.rules.create(coord, ASSIGN);
  Object.assign(w.rows.mediaRule[0], { active: false, disabledReason: 'A pessoa da regra saiu da equipe.' });
  w.rows.adminUser.find((u) => u.id === 'ana')!.status = 'SUSPENDED';
  assert.equal((await w.rules.update(coord, id, { name: 'Outro nome' })).assignUser?.inTeam, false);
  await assert.rejects(w.rules.update(coord, id, { active: true }), is422); // religar exige pessoa da equipe
  const back = await w.rules.update(coord, id, { active: true, assignUserId: 'u1' });
  assert.deepEqual([back.active, back.disabledReason, back.assignUser?.id], [true, null, 'u1']);
  assert.equal(w.audit.at(-1)?.action, 'UPDATE');
});

test('ordem exige o conjunto exato; apagar grava auditoria', async () => {
  const a = await w.rules.create(coord, NOTIFY);
  const b = await w.rules.create(coord, { ...NOTIFY, name: 'Outra' });
  await assert.rejects(w.rules.reorder(coord, [a.id]), is422);
  await assert.rejects(w.rules.reorder(coord, [a.id, a.id]), is422);
  assert.deepEqual((await w.rules.reorder(coord, [b.id, a.id])).map((r) => r.id), [b.id, a.id]);
  await w.rules.remove(coord, a.id);
  assert.deepEqual([w.rows.mediaRule.map((r) => r.id), w.audit.at(-1)?.action], [[b.id], 'DELETE']);
});

test('prévia: demandas abertas que passam no filtro, só da igreja, sem gravar', async () => {
  w.task('t1', { urgent: true });
  w.task('t2', { urgent: false });
  w.task('t3', { urgent: true, status: 'PUBLISHED' });
  w.task('t4', { urgent: true, tenantId: OTHER_TENANT.id });
  const out = await w.rules.preview(TENANT.id, { ...NOTIFY, urgentOnly: true });
  assert.deepEqual([out.matchingNow, out.sample.map((t) => t.id)], [1, ['t1']]);
  assert.deepEqual([w.rows.mediaRule.length, w.runs().length, w.mails.length], [0, 0, 0]);
});

test('prévia por tempo: só as que a primeira rodada avisaria', async () => {
  const old = new Date(Date.now() - 6 * 86_400_000);
  w.task('velha', { status: 'IN_PROGRESS', assigneeId: 'ana', createdAt: old });
  w.task('sem', { status: 'IN_PROGRESS', assigneeId: null, createdAt: old }); // ninguém para avisar
  w.task('nova', { status: 'IN_PROGRESS', assigneeId: 'ana', createdAt: new Date() });
  const body = { name: 'R', trigger: 'TASK_STALE', staleStatus: 'IN_PROGRESS', days: 5, action: 'NOTIFY', notifyTo: ['ASSIGNEE'] };
  assert.deepEqual((await w.rules.preview(TENANT.id, body as CreateRuleDto)).sample.map((t) => t.id), ['velha']);
});

test('rotas: ver exige MEDIA_ADMIN VIEW; escrever, EDIT; a equipe não entra', () => {
  const viewer = member({ MEDIA_ADMIN: 'VIEW' });
  const is403 = (e: unknown) => e instanceof ForbiddenException;
  for (const m of ['list', 'runs']) {
    assert.ok(check(MediaRulesController, m, viewer));
    assert.throws(() => check(MediaRulesController, m, ana), is403);
  }
  for (const m of ['create', 'update', 'remove', 'reorder', 'preview']) {
    assert.ok(check(MediaRulesController, m, coord));
    assert.throws(() => check(MediaRulesController, m, viewer), is403);
    assert.throws(() => check(MediaRulesController, m, bia), is403);
  }
});

test('ministério ou tipo de peça apagado continua no filtro da regra, com o nome de removido', async () => {
  const ministry = newRow('ministry', { tenantId: TENANT.id, name: 'Jovens' });
  w.rows.ministry.push(ministry);
  const { id } = await w.rules.create(coord, { ...NOTIFY, ministryIds: [ministry.id], pieceTypeIds: [PIECE_TYPE_IDS[0]] });
  w.rows.ministry.splice(0);
  w.rows.mediaPieceType.splice(w.rows.mediaPieceType.findIndex((t) => t.id === PIECE_TYPE_IDS[0]), 1);
  const [rule] = await w.rules.list(TENANT.id);
  assert.deepEqual(rule.ministries, [{ id: ministry.id, name: 'Ministério removido' }]);
  assert.deepEqual(rule.pieceTypes, [{ id: PIECE_TYPE_IDS[0], name: 'Tipo removido', active: false }]);
  const saved = await w.rules.update(coord, id, { message: 'Oi', ministryIds: [ministry.id], pieceTypeIds: [PIECE_TYPE_IDS[0]] });
  assert.equal(saved.ministries.length, 1);
});
