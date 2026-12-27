import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { beforeEach } from 'node:test';
import { OTHER_TENANT, REQUEST_ID, seedAcceptScenario } from '../settings/testing';
import { ana, coord, TENANT_A } from '../tasks/testing';
import { triggerOf } from './media-rules.service';
import { type RuleWorld, ruleWorld, settle } from './testing';

let w: RuleWorld;
beforeEach(() => (w = ruleWorld()));
const NOTIFY = { action: 'NOTIFY', actionParams: { to: ['TEAM'] } };
const moved = (toStatus: string) => ({ ...NOTIFY, trigger: 'TASK_MOVED', triggerParams: { toStatus } });

test('ação feita por regra não dispara regra; criação e mudança de coluna disparam', () => {
  assert.deepEqual(triggerOf({ kind: 'CREATED', fromStatus: null, toStatus: 'TODO', meta: null }), { trigger: 'TASK_CREATED' });
  assert.deepEqual(triggerOf({ kind: 'STATUS_CHANGED', fromStatus: 'TODO', toStatus: 'IN_PROGRESS', meta: { manual: true } }), {
    trigger: 'TASK_MOVED',
    toStatus: 'IN_PROGRESS',
  });
  assert.equal(triggerOf({ kind: 'ASSIGNED', fromStatus: null, toStatus: null, meta: { ruleId: 'r1', ruleName: 'R' } }), null);
  assert.equal(triggerOf({ kind: 'STATUS_CHANGED', fromStatus: 'TODO', toStatus: 'IN_PROGRESS', meta: { ruleId: 'r1' } }), null);
  assert.equal(triggerOf({ kind: 'CANCELED', fromStatus: 'TODO', toStatus: 'CANCELED', meta: null }), null);
});

test('só enfileira com regra ativa da própria igreja para o gatilho', async () => {
  const event = { id: 'e1', tenantId: TENANT_A, taskId: 't1', kind: 'CREATED', fromStatus: null, toStatus: 'TODO' as const };
  w.rule({ ...NOTIFY, trigger: 'TASK_CREATED', tenantId: OTHER_TENANT.id });
  w.rule({ ...NOTIFY, trigger: 'TASK_CREATED', active: false });
  w.rule(moved('TODO'));
  await w.rules.onTaskEvent(event);
  assert.equal(w.rows.mediaJob.length, 0);
  w.rule({ ...NOTIFY, trigger: 'TASK_CREATED' });
  await w.rules.onTaskEvent(event);
  const [job] = w.rows.mediaJob;
  assert.deepEqual([job.type, job.tenantId, job.payload], ['RUN_TASK_RULES', TENANT_A, { eventId: 'e1' }]);
  assert.ok(job.runAfter > new Date()); // dá tempo de a transação de quem mexeu fechar
});

test('falha nas regras nunca derruba nem atrasa a ação da pessoa', async () => {
  w.rule(moved('IN_PROGRESS'));
  w.task('t1');
  Object.assign(w.db.mediaRule, { count: async () => Promise.reject(new Error('banco fora')) });
  assert.equal((await w.tasks.move(ana, 't1', { toStatus: 'IN_PROGRESS', afterTaskId: null })).status, 'IN_PROGRESS');
  Object.assign(w.db.mediaRule, { count: () => new Promise(() => undefined) }); // nunca responde
  assert.equal((await w.tasks.move(ana, 't1', { toStatus: 'TODO', afterTaskId: null })).status, 'TODO');
  await settle();
  assert.equal(w.rows.mediaJob.length, 0);
});

test('o job nasce fora da transação da pessoa', async () => {
  w.rule(moved('IN_PROGRESS'));
  w.task('t1');
  const args: unknown[][] = [];
  const enqueue = w.jobs.enqueue.bind(w.jobs);
  w.jobs.enqueue = (...a) => (args.push(a), enqueue(...a));
  await w.tasks.move(ana, 't1', { toStatus: 'IN_PROGRESS', afterTaskId: null });
  await settle();
  assert.deepEqual([args.length, args[0].length], [1, 1]); // sem o segundo argumento, `tx`
});

test('cada caminho real que cria ou move demanda chega às regras', async () => {
  const seen: string[] = [];
  w.rules.onTaskEvent = async (e) => void (triggerOf(e) && seen.push(`${e.kind}:${e.fromStatus ?? ''}>${e.toStatus}`));
  seedAcceptScenario(w);
  const [item] = w.rows.mediaRequestItem;
  await w.accept.accept(coord, REQUEST_ID, { items: [{ requestItemId: item.id, create: true }] } as never);
  const { id } = await w.tasks.create(ana, { title: 'À mão' });
  await w.tasks.move(ana, id, { toStatus: 'IN_PROGRESS', afterTaskId: null });
  await w.tasks.systemMove(id, 'IN_APPROVAL'); // enviar para aprovação e decisão passam por aqui
  await w.tasks.systemMove(id, 'APPROVED');
  await w.tasks.publish(ana, id, {});
  await w.tasks.cancel(coord, id, { reason: 'engano' }); // cancelar não é gatilho
  await w.tasks.reopen(coord, id);
  await w.tasks.move(coord, id, { toStatus: 'APPROVED', afterTaskId: null, reason: 'à força' });
  assert.deepEqual(seen, [
    'CREATED:>TODO',
    'CREATED:>TODO',
    'STATUS_CHANGED:TODO>IN_PROGRESS',
    'STATUS_CHANGED:IN_PROGRESS>IN_APPROVAL',
    'STATUS_CHANGED:IN_APPROVAL>APPROVED',
    'PUBLISHED:APPROVED>PUBLISHED',
    'REOPENED:CANCELED>TODO',
    'STATUS_CHANGED:TODO>APPROVED',
  ]);
});

const MEDIA = join(process.cwd(), 'src/modules/media');
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(join(dir, e.name)) : /(?<!\.spec)\.ts$/.test(e.name) && e.name !== 'testing.ts' ? [join(dir, e.name)] : [],
  );

test('nenhum arquivo além do registrador grava MediaTaskEvent', () => {
  const bad = sources(MEDIA).filter(
    (f) => !f.endsWith('media-task-history.service.ts') && /mediaTaskEvent\s*\.\s*create/.test(readFileSync(f, 'utf8')),
  );
  assert.deepEqual(bad, []);
});

test('nada em rules/ muda coluna, posição, publicação ou cancelamento da demanda', () => {
  const bad = sources(join(MEDIA, 'rules')).flatMap((f) => {
    const writes = readFileSync(f, 'utf8').match(/mediaTask\s*\.\s*(update|updateMany|upsert|delete|deleteMany|create)\b[^;]*;/g) ?? [];
    return writes.filter((s) => !/data: \{ assigneeId: [\w.]+ \}/.test(s));
  });
  assert.deepEqual(bad, []);
  assert.ok(!sources(join(MEDIA, 'rules')).some((f) => /TasksService|systemMove/.test(readFileSync(f, 'utf8'))));
});
