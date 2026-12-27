import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { newRow, OTHER_TENANT, PIECE_TYPE_IDS, REQUEST_ID, type Row, seedRequest, TENANT, TOKEN } from '../settings/testing';
import { type RuleWorld, ruleWorld } from './testing';

const CREATED = { trigger: 'TASK_CREATED', triggerParams: {} };
const moved = (toStatus: string) => ({ trigger: 'TASK_MOVED', triggerParams: { toStatus } });
const assignTo = (userId: string, overwrite = false) => ({ action: 'ASSIGN', actionParams: { userId, overwrite } });
const notify = (...to: string[]) => ({ action: 'NOTIFY', actionParams: { to } });
const checklist = (...items: string[]) => ({ action: 'ADD_CHECKLIST', actionParams: { items } });

let w: RuleWorld;
beforeEach(() => (w = ruleWorld()));
const born = (taskId: string) => w.event(taskId, 'TODO', { kind: 'CREATED' });
const outcomes = () => w.runs().map((r) => r.outcome);
const byRule = () => w.rows.mediaTaskEvent.filter((e) => e.meta?.ruleId);

test('o mesmo acontecimento entregue duas vezes aplica a regra uma vez', async () => {
  const rule = w.rule({ ...CREATED, ...assignTo('ana'), name: 'Vai para a Ana' });
  w.task('t1');
  const event = born('t1');
  await w.runner.runForEvent(w.job(event));
  w.stored('t1').assigneeId = null; // alguém desfez; a segunda entrega não pode refazer
  await w.runner.runForEvent(w.job(event));
  assert.equal(w.stored('t1').assigneeId, null);
  assert.deepEqual(w.runs().map((r) => [r.dedupeKey, r.outcome]), [[`event:${event.id}`, 'APPLIED']]);
  assert.deepEqual(
    byRule().map((e) => [e.kind, e.meta, e.actorId, e.actorName]),
    [['ASSIGNED', { from: null, to: 'ana', ruleId: rule.id, ruleName: 'Vai para a Ana' }, null, 'Regra: Vai para a Ana']],
  );
  assert.deepEqual(w.to(), ['ana@example.com']); // o aviso de demanda atribuída da etapa 3
  assert.equal(w.rows.mediaJob.length, 0); // e a ação da regra não disparou outra
});

test('duas entregas ao mesmo tempo aplicam uma vez só', async () => {
  w.rule({ ...CREATED, ...checklist('Legenda') });
  w.task('t1');
  const job = w.job(born('t1'));
  await Promise.all([w.runner.runForEvent(job), w.runner.runForEvent(job)]);
  assert.deepEqual([w.runs().length, w.rows.mediaTaskChecklistItem.length], [1, 1]);
});

test('uma igreja nunca aplica regra em demanda de outra', async () => {
  w.rule({ ...CREATED, ...assignTo('bia'), tenantId: OTHER_TENANT.id });
  w.task('t1');
  const event = born('t1');
  await w.runner.runForEvent(w.job(event));
  assert.equal(w.stored('t1').assigneeId, null);
  // job de uma igreja apontando para o acontecimento de outra: não acha nada
  await w.runner.runForEvent(w.job(event, { tenantId: OTHER_TENANT.id, createdAt: new Date(Date.now() - 120_000) }));
  assert.deepEqual([w.stored('t1').assigneeId, w.runs().length, w.mails.length], [null, 0, 0]);
});

test('nenhuma ação muda a coluna, a posição, a publicação ou o cancelamento', async () => {
  for (const action of [assignTo('ana'), checklist('Agendar'), notify('TEAM')]) w.rule({ ...moved('APPROVED'), ...action });
  const task = w.task('t1', { status: 'APPROVED' });
  const pick = (t: Row) => [t.status, t.position, t.publishedAt, t.publishedUrl, t.canceledAt, t.approvedAt];
  const before = pick(task);
  await w.runner.runForEvent(w.job(w.event('t1', 'APPROVED', { fromStatus: 'IN_APPROVAL' })));
  assert.deepEqual(outcomes(), ['APPLIED', 'APPLIED', 'APPLIED']);
  assert.deepEqual(pick(w.stored('t1')), before);
  assert.ok(byRule().every((e) => e.toStatus === null && e.fromStatus === null));
});

test('ordem da lista, filtro que não bate e coluna diferente', async () => {
  w.rule({ ...CREATED, ...assignTo('u2'), sortOrder: 9000 });
  w.rule({ ...CREATED, ...assignTo('ana'), sortOrder: 100 });
  w.rule({ ...CREATED, ...assignTo('u1'), sortOrder: 50, conditions: { urgentOnly: true } });
  w.rule({ ...moved('TODO'), ...assignTo('u1'), sortOrder: 10 });
  w.task('t1');
  await w.runner.runForEvent(w.job(born('t1')));
  assert.equal(w.stored('t1').assigneeId, 'ana');
  assert.deepEqual(outcomes(), ['APPLIED', 'SKIPPED']); // a segunda encontrou responsável; as outras nem contam
});

test('demanda que já saiu da coluna, cancelada ou com responsável: não se aplicou', async () => {
  w.rule({ ...moved('IN_PROGRESS'), ...assignTo('ana', true) });
  w.task('saiu', { status: 'IN_APPROVAL' });
  w.task('trocou', { status: 'IN_PROGRESS', assigneeId: 'u1' });
  await w.runner.runForEvent(w.job(w.event('saiu', 'IN_PROGRESS', { fromStatus: 'TODO' })));
  await w.runner.runForEvent(w.job(w.event('trocou', 'IN_PROGRESS', { fromStatus: 'TODO' })));
  assert.deepEqual([outcomes(), w.stored('saiu').assigneeId, w.stored('trocou').assigneeId], [['SKIPPED', 'APPLIED'], null, 'ana']);
  w.rule({ ...CREATED, ...checklist('Item') });
  w.task('cancelada', { status: 'CANCELED' });
  await w.runner.runForEvent(w.job(born('cancelada')));
  assert.deepEqual([outcomes().at(-1), w.rows.mediaTaskChecklistItem.length], ['SKIPPED', 0]);
});

test('checklist: pula texto igual, para nos 30 e grava o que entrou', async () => {
  w.rule({ ...CREATED, ...checklist('Legenda', 'Revisar', 'Exportar') });
  w.task('t1');
  const item = (text: string, sortOrder: number) => newRow('mediaTaskChecklistItem', { tenantId: TENANT.id, taskId: 't1', text, sortOrder });
  w.rows.mediaTaskChecklistItem.push(item(' Legenda ', 0), ...Array.from({ length: 28 }, (_, i) => item(`Item ${i}`, i + 1)));
  await w.runner.runForEvent(w.job(born('t1')));
  assert.equal(w.rows.mediaTaskChecklistItem.length, 30);
  assert.deepEqual([byRule()[0].kind, byRule()[0].meta.items], ['RULE_CHECKLIST_ADDED', ['Revisar']]);
  await w.runner.runForEvent(w.job(born('t1')));
  assert.deepEqual([outcomes(), w.rows.mediaTaskChecklistItem.length], [['APPLIED', 'SKIPPED'], 30]);
});

test('regra com pessoa fora da equipe é desligada na primeira execução, com o motivo e um e-mail só', async () => {
  const rule = w.rule({ ...CREATED, ...assignTo('rui'), name: 'Vai para o Rui' }); // suspenso
  w.task('t1');
  w.task('t2');
  await w.runner.runForEvent(w.job(born('t1')));
  await w.runner.runForEvent(w.job(born('t2')));
  assert.deepEqual([rule.active, rule.disabledReason], [false, 'A pessoa da regra saiu da equipe.']);
  const audit = w.audit.filter((a) => a.action === 'DISABLE');
  assert.deepEqual([audit.length, audit[0].entityType, audit[0].actor ?? null], [1, 'MediaRule', null]);
  assert.deepEqual([outcomes(), w.to(), w.stored('t1').assigneeId], [['FAILED'], ['coord@exemplo.org'], null]);
});

test('todos os tipos de peça do filtro desativados desligam a regra; um ativo basta para seguir', async () => {
  const [a, b] = PIECE_TYPE_IDS;
  w.rows.mediaPieceType.find((t) => t.id === a)!.active = false;
  const dead = w.rule({ ...CREATED, ...notify('TEAM'), conditions: { pieceTypeIds: [a] } });
  const alive = w.rule({ ...CREATED, ...notify('COORDINATION'), conditions: { pieceTypeIds: [a, b] } });
  w.task('t1', { pieceTypeId: b });
  await w.runner.runForEvent(w.job(born('t1')));
  assert.deepEqual([dead.active, dead.disabledReason, alive.active], [false, 'Os tipos de peça da regra foram desativados.', true]);
});

test('evento ainda não visível: espera uma vez e depois desiste sem erro', async () => {
  w.rule({ ...CREATED, ...assignTo('ana') });
  await assert.rejects(w.runner.runForEvent(w.job({ id: 'nao-existe' }, { createdAt: new Date(Date.now() - 10_000) })));
  await w.runner.runForEvent(w.job({ id: 'nao-existe' }, { createdAt: new Date(Date.now() - 120_000) }));
  assert.equal(w.runs().length, 0);
});

test('e-mail fora do ar: execução FAILED sem lançar; a quinta falha seguida desliga a regra', async () => {
  w = ruleWorld({ mailFailsFor: () => true });
  const rule = w.rule({ ...CREATED, ...notify('COORDINATION') });
  w.task('t1');
  for (let i = 1; i <= 5; i++) {
    assert.equal(rule.active, true);
    await w.runner.runForEvent(w.job(born('t1')));
  }
  assert.deepEqual([outcomes(), rule.active, rule.disabledReason], [Array(5).fill('FAILED'), false, 'Falhou 5 vezes seguidas.']);
});

test('uma regra que quebra não impede a seguinte', async () => {
  w.rule({ ...CREATED, ...assignTo('ana') });
  w.rule({ ...CREATED, ...checklist('Item') });
  w.task('t1');
  Object.assign(w.db.mediaTask, { update: async () => Promise.reject(new Error('falhou')) });
  await w.runner.runForEvent(w.job(born('t1')));
  assert.deepEqual([outcomes(), w.rows.mediaTaskChecklistItem.length], [['FAILED', 'APPLIED'], 1]);
});

test('aviso à equipe leva a mensagem; quem pediu recebe só título, acompanhamento e publicação', async () => {
  seedRequest(w);
  w.rule({ ...moved('PUBLISHED'), action: 'NOTIFY', actionParams: { to: ['REQUESTER', 'ASSIGNEE'], message: 'Conversa <interna>' } });
  w.task('t1', { status: 'PUBLISHED', requestId: REQUEST_ID, assigneeId: 'ana', title: 'Arte <1>', publishedUrl: 'https://exemplo.org/post' });
  await w.runner.runForEvent(w.job(w.event('t1', 'PUBLISHED', { kind: 'PUBLISHED', fromStatus: 'APPROVED' })));
  assert.deepEqual(w.to(), ['ana@example.com', 'fulano@exemplo.org']);
  const [team, requester] = w.mails;
  assert.ok(team.html.includes('Conversa &lt;interna&gt;') && team.html.includes('/midia/demandas/t1') && team.html.includes('Arte &lt;1&gt;'));
  assert.ok(requester.html.includes(`/pedido/${TOKEN}`) && requester.html.includes('https://exemplo.org/post'));
  assert.ok(!/interna|\/midia\/demandas/.test(requester.html + requester.text));
  assert.deepEqual([byRule()[0].kind, byRule()[0].meta.recipients, outcomes()], ['RULE_NOTIFIED', 2, ['APPLIED']]);
});
