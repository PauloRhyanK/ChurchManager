import assert from 'node:assert/strict';
import test from 'node:test';
import { newRow, OTHER_TENANT, TENANT } from '../settings/testing';
import { type RuleWorldOptions, ruleWorld } from './testing';

const NOON = new Date('2026-12-21T15:00:00Z'); // 12h em Brasília
const SIX_DAYS_AGO = new Date('2026-12-15T15:00:00Z');
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

/** T1 e T2 paradas há 6 dias com a Ana; T3 aprovada, publica hoje, com a Ana. */
function timeWorld(opts: RuleWorldOptions = {}) {
  const w = ruleWorld(opts);
  const stale = w.rule({
    name: 'Parada',
    trigger: 'TASK_STALE',
    triggerParams: { status: 'IN_PROGRESS', days: 5 },
    action: 'NOTIFY',
    actionParams: { to: ['ASSIGNEE', 'COORDINATION'] },
  });
  w.rule({ name: 'Publicar', trigger: 'PUBLISH_DATE', triggerParams: { daysBefore: 0 }, action: 'NOTIFY', actionParams: { to: ['ASSIGNEE'] } });
  const base = { assigneeId: 'ana', createdAt: SIX_DAYS_AGO };
  w.task('t1', { ...base, status: 'IN_PROGRESS', title: 'Primeira' });
  w.task('t2', { ...base, status: 'IN_PROGRESS', title: 'Segunda' });
  w.task('t3', { ...base, status: 'APPROVED', title: 'Terceira', publishDate: day('2026-12-21') });
  return { ...w, stale };
}
const outcomes = (w: ReturnType<typeof timeWorld>, outcome: string) => w.runs().filter((r) => r.outcome === outcome).length;

test('demanda parada avisa uma vez por estadia e os avisos saem agrupados por pessoa', async () => {
  const w = timeWorld();
  await w.runner.runTimeRules(NOON);
  assert.deepEqual(w.to().sort(), ['ana@example.com', 'coord@exemplo.org']);
  const mail = w.mails.find((m) => m.to === 'ana@example.com')!;
  assert.ok(['Primeira', 'Segunda', 'Terceira'].every((t) => mail.html.includes(t)));
  assert.deepEqual([outcomes(w, 'APPLIED'), w.rows.mediaTaskEvent.map((e) => e.kind)], [3, Array(3).fill('RULE_NOTIFIED')]);
  await w.runner.runTimeRules(new Date(NOON.getTime() + 30 * 60_000));
  assert.equal(w.mails.length, 2); // nada novo na rodada seguinte

  // voltou para a coluna e parou de novo: outra estadia, outro aviso
  w.event('t1', 'IN_PROGRESS', { fromStatus: 'TODO', createdAt: new Date('2026-12-22T12:00:00Z') });
  await w.runner.runTimeRules(new Date('2026-12-28T15:00:00Z'));
  assert.deepEqual(w.runs().filter((r) => r.taskId === 't1').length, 2);
});

test('fora do horário, nada sai', async () => {
  for (const t of ['2026-12-21T10:30:00Z', '2026-12-21T23:00:00Z']) {
    const w = timeWorld();
    await w.runner.runTimeRules(new Date(t));
    assert.deepEqual([w.mails.length, w.runs().length], [0, 0]);
  }
});

test('um endereço falha: os outros recebem e só fica FAILED a execução sem nenhum envio', async () => {
  const w = timeWorld({ mailFailsFor: (to) => to === 'coord@exemplo.org' });
  await w.runner.runTimeRules(NOON);
  assert.deepEqual([w.to(), outcomes(w, 'FAILED')], [['ana@example.com'], 0]);
  const other = timeWorld({ mailFailsFor: () => true });
  await other.runner.runTimeRules(NOON);
  assert.deepEqual([outcomes(other, 'FAILED'), other.rows.mediaTaskEvent.length], [3, 0]);
});

test('sem ninguém para avisar não gasta a vez: avisa quando houver responsável', async () => {
  const w = timeWorld();
  w.rows.mediaWorkflowSettings[0].notifyEmails = [];
  w.stored('t1').assigneeId = null;
  await w.runner.runTimeRules(NOON);
  assert.deepEqual(w.runs().map((r) => r.taskId).sort(), ['t2', 't3']);
  w.stored('t1').assigneeId = 'u1';
  await w.runner.runTimeRules(NOON);
  assert.deepEqual(w.to(), ['ana@example.com', 'u1@example.com']);
});

test('cada igreja só avisa das próprias demandas e para a própria equipe', async () => {
  const w = timeWorld();
  w.rule({
    tenantId: OTHER_TENANT.id,
    trigger: 'TASK_STALE',
    triggerParams: { status: 'IN_PROGRESS', days: 5 },
    action: 'NOTIFY',
    actionParams: { to: ['TEAM'] },
  });
  w.task('b1', { tenantId: OTHER_TENANT.id, status: 'IN_PROGRESS', title: 'Da outra igreja', createdAt: SIX_DAYS_AGO });
  await w.runner.runTimeRules(NOON);
  const other = w.mails.filter((m) => m.html.includes('Da outra igreja'));
  assert.deepEqual(other.map((m) => m.to), ['bia@example.com']);
  assert.ok(!/Primeira|Segunda|Terceira/.test(other[0].html));
});

test('falha ao preparar uma igreja não impede a outra', async () => {
  const w = timeWorld();
  w.rule({ tenantId: OTHER_TENANT.id, trigger: 'PUBLISH_DATE', triggerParams: { daysBefore: 0 }, action: 'NOTIFY', actionParams: { to: ['TEAM'] } });
  w.task('b1', { tenantId: OTHER_TENANT.id, status: 'APPROVED', publishDate: day('2026-12-21') });
  const get = w.workflow.get.bind(w.workflow);
  w.workflow.get = (tenantId) => (tenantId === TENANT.id ? Promise.reject(new Error('falhou')) : get(tenantId));
  await w.runner.runTimeRules(NOON);
  assert.deepEqual(w.to(), ['bia@example.com']);
});

test('limpeza apaga só execução com mais de 180 dias', async () => {
  const w = ruleWorld();
  const run = (dedupeKey: string, createdAt: Date) =>
    w.runs().push(newRow('mediaRuleRun', { tenantId: TENANT.id, ruleId: 'r', taskId: 't', dedupeKey, outcome: 'APPLIED', createdAt }));
  run('velha', new Date(NOON.getTime() - 181 * 86_400_000));
  run('nova', new Date(NOON.getTime() - 179 * 86_400_000));
  await w.runner.cleanupRuns(NOON);
  assert.deepEqual(w.runs().map((r) => r.dedupeKey), ['nova']);
});

const HALF_HOUR = 30 * 60_000;

test('uma queda do e-mail com muitas demandas não desliga a regra, e o aviso sai na rodada seguinte', async () => {
  let down = true;
  const w = timeWorld({ mailFailsFor: () => down });
  for (const id of ['t4', 't5', 't6', 't7']) w.task(id, { assigneeId: 'ana', createdAt: SIX_DAYS_AGO, status: 'IN_PROGRESS', title: id });
  await w.runner.runTimeRules(NOON);
  assert.ok(w.rows.mediaRule.every((r) => r.active)); // seis falhas, mas de uma rodada só
  down = false;
  await w.runner.runTimeRules(new Date(NOON.getTime() + HALF_HOUR));
  assert.deepEqual([w.to().sort(), outcomes(w, 'APPLIED')], [['ana@example.com', 'coord@exemplo.org'], 7]);
  await w.runner.runTimeRules(new Date(NOON.getTime() + 2 * HALF_HOUR));
  assert.equal(w.mails.length, 2); // quem já recebeu não recebe de novo
});

test('cada demanda é tentada até 3 vezes, e a regra só é desligada depois de 5 rodadas sem nenhum envio', async () => {
  const w = timeWorld({ mailFailsFor: () => true });
  const publish = w.rows.mediaRule.find((r) => r.name === 'Publicar')!;
  for (let n = 0; n < 4; n++) await w.runner.runTimeRules(new Date(NOON.getTime() + n * HALF_HOUR));
  assert.deepEqual([w.runs().filter((r) => r.ruleId === publish.id).length, publish.active], [3, true]);
  for (let n = 4; n < 6; n++) {
    w.task(`p${n}`, { assigneeId: 'ana', createdAt: SIX_DAYS_AGO, status: 'APPROVED', title: 'Nova', publishDate: day('2026-12-21') });
    await w.runner.runTimeRules(new Date(NOON.getTime() + n * HALF_HOUR));
  }
  assert.equal(publish.active, false);
});
