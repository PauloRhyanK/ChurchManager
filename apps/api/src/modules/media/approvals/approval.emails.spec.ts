import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildChangesRequestedEmail, buildExternalStepEmail } from './approval.emails';

const piece = { to: 'ana@exemplo.com', churchName: 'Igreja Exemplo', taskNumber: 112, taskTitle: 'Arte · Retiro de jovens', version: 1 };
test('texto do aprovador nunca vira marcação (Review Focus 3)', () => {
  const msg = buildChangesRequestedEmail({ ...piece, approverName: '<b>Marcos</b>', note: '<img src=x onerror=alert(1)>', comments: ['<script>alert(1)</script>'], url: 'https://painel.exemplo/midia/demandas/t1/versao/v1' });
  assert.equal(msg.subject, 'Ajustes pedidos: Arte · Retiro de jovens (versão 1)');
  assert.doesNotMatch(msg.html, /<script>|<img src=x|<b>Marcos/); assert.match(msg.html, /&lt;script&gt;/);
});
test('título com marcação não entra no corpo, e o prazo sai no horário de Brasília', () => {
  const msg = buildExternalStepEmail({ ...piece, taskTitle: 'Arte <i>', approverName: 'Marcos', url: 'https://painel.exemplo/p/x/aprovacao/t', dueAt: new Date('2026-12-22T01:30:00Z') });
  assert.doesNotMatch(msg.html, /<i>/);
  assert.match(msg.text ?? '', /21\/12 às 22:30/);
});
