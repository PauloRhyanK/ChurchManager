import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';
import { Logger } from '@nestjs/common';
import type { EmailMessage } from '../../mail/mailer';
import { TENANT } from '../settings/testing';
import { buildTaskEmail } from './task-emails';
import { ana, coord, day, SUSPENDED, taskWorld, type TaskWorld, TENANT_A, u1 } from './testing';

const [T1, T_SUSP, T_SOON, T_LATE] = ['t1', 't-susp', 't-soon', 't-late'];
let w: TaskWorld;
/** `sent` guarda só o que não falhou; `failFor` lança para aquele destinatário. */
let mailer: { sent: EmailMessage[]; failFor?: string; send(m: EmailMessage): Promise<void> };
const log = mock.method(Logger.prototype, 'log', () => undefined);
const error = mock.method(Logger.prototype, 'error', () => undefined);
after(() => mock.restoreAll());

const to = () => mailer.sent.map((m) => m.to);

beforeEach(() => {
  log.mock.resetCalls();
  error.mock.resetCalls();
  mailer = {
    sent: [],
    async send(m) {
      if (m.to === mailer.failFor) throw new Error('caixa cheia');
      mailer.sent.push(m);
    },
  };
  w = taskWorld({ mailer });
  w.rows.mediaWorkflowSettings[0].notifyEmails = ['coord@example.com'];
  w.task(T1, { number: 112, assigneeId: 'ana' });
  w.task(T_SUSP, { assigneeId: SUSPENDED });
});

const seedDue = () => {
  w.task(T_SOON, { assigneeId: 'ana', dueDate: day('2026-12-25') });
  w.task(T_LATE, { assigneeId: 'ana', dueDate: day('2026-12-22') });
};
const at = (hh: string) => new Date(`2026-12-23T${hh}:00:00-03:00`);

test('atribuir manda um e-mail ao responsável; Mailer que lança não derruba; suspenso não recebe', async () => {
  mailer.failFor = 'ana@example.com';
  await w.notify.assigned(TENANT_A, T1); // não rejeita
  assert.equal(error.mock.callCount(), 1);
  mailer.failFor = undefined;
  await w.notify.assigned(TENANT_A, T1);
  await w.notify.assigned(TENANT_A, T_SUSP);
  assert.deepEqual(to(), ['ana@example.com']);
  assert.match(mailer.sent[0].subject, /Demanda 112/);
  assert.match(mailer.sent[0].html, /\/midia\/demandas\//);
  assert.deepEqual(log.mock.calls.map((c) => (c as { arguments: unknown[] }).arguments[0]), Array(2).fill('Aviso ASSIGNED da demanda 112 para an***@example.com'));
});

test('rotina: um aviso por demanda e por prazo; prazo novo rearma; falha de um e-mail não trava os outros', async () => {
  seedDue();
  mailer.failFor = 'coord@example.com';
  assert.deepEqual(await w.routine.run(at('07')), { reminders: 0, overdue: 0 }); // fora de 8h–20h
  assert.deepEqual(await w.routine.run(at('09')), { reminders: 1, overdue: 1 });
  assert.deepEqual(await w.routine.run(at('10')), { reminders: 0, overdue: 0 }); // não repete
  w.stored(T_LATE).dueDate = day('2026-12-21');
  assert.deepEqual(await w.routine.run(at('11')), { reminders: 0, overdue: 1 }); // o prazo mudou
  assert.deepEqual(w.recorded.map((h) => `${h.kind} ${h.meta?.dueDate}`).sort(), [
    'DUE_REMINDER 2026-12-25',
    'OVERDUE_NOTICE 2026-12-21',
    'OVERDUE_NOTICE 2026-12-22',
  ]);
  assert.deepEqual(to(), ['ana@example.com', 'ana@example.com', 'ana@example.com']);
});

test('rotina: atraso também vai para notifyEmails, sem repetir; aprovada não avisa; lembrete espera responsável ativo', async () => {
  w.rows.mediaWorkflowSettings[0].notifyEmails = ['coord@example.com', 'ANA@example.com'];
  w.task(T_LATE, { assigneeId: 'ana', dueDate: day('2026-12-22') });
  w.task('ok', { status: 'APPROVED', assigneeId: 'ana', dueDate: day('2026-12-20') });
  w.task('sem', { assigneeId: null, dueDate: day('2026-12-24') });
  w.stored(T_SUSP).dueDate = day('2026-12-24');
  assert.deepEqual(await w.routine.run(at('09')), { reminders: 0, overdue: 1 });
  assert.deepEqual(to().sort(), ['ana@example.com', 'coord@example.com']);
  w.stored('sem').assigneeId = 'ana';
  assert.deepEqual(await w.routine.run(at('10')), { reminders: 1, overdue: 0 }); // avisa quando alguém é atribuído
});

test('mensagem nova avisa o responsável, menos quando foi ele quem escreveu', async () => {
  await w.activity.addComment(ana, T1, { body: 'minha' });
  assert.deepEqual(to(), []);
  await w.activity.addComment(coord, T1, { body: '<b>e aí?</b>' });
  assert.deepEqual(to(), ['ana@example.com']);
  assert.match(mailer.sent[0].subject, /Nova mensagem na demanda 112/);
  assert.ok(mailer.sent[0].html.includes('&lt;b&gt;e aí?'));
});

test('criar com responsável e trocar o responsável avisam; editar outra coisa não', async () => {
  const { id } = await w.tasks.create(ana, { title: 'Arte', assigneeId: 'u1' });
  await w.tasks.update(ana, id, { title: 'Arte 2' });
  await w.tasks.update(ana, id, { assigneeId: 'u2' });
  await w.tasks.update(ana, id, { assigneeId: null });
  assert.deepEqual(to(), [u1.email.replace('exemplo.org', 'example.com'), 'u2@example.com']);
});

test('assuntos e escape do e-mail', () => {
  const base = { to: 'a@example.com', churchName: TENANT.name, url: 'http://x/midia/demandas/1', task: { number: 112, title: 'Arte <1>', dueDate: '2026-12-25' } };
  assert.deepEqual(
    (['ASSIGNED', 'DUE_SOON', 'OVERDUE'] as const).map((kind) => buildTaskEmail({ ...base, kind }).subject),
    ['Demanda 112 atribuída a você', 'Demanda 112 vence em breve', 'Demanda 112 está atrasada'],
  );
  const { html, text } = buildTaskEmail({ ...base, kind: 'DUE_SOON' });
  assert.ok(html.includes('Arte &lt;1&gt;') && html.includes('25/12/2026') && text?.includes(base.url));
});
