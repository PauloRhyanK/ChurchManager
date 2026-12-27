import assert from 'node:assert/strict';
import test from 'node:test';
import { lastValueFrom, of } from 'rxjs';
import { RequestLoggingInterceptor } from './request-logging.interceptor';

/** Roda o interceptor num pedido e devolve o que foi para o console. */
async function logsFor(req: { method: string; originalUrl: string; body?: unknown }): Promise<unknown[][]> {
  const lines: unknown[][] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => void lines.push(args);
  try {
    const context = { switchToHttp: () => ({ getRequest: () => req }) } as never;
    await lastValueFrom(new RequestLoggingInterceptor().intercept(context, { handle: () => of({ ok: true }) }));
  } finally {
    console.log = original;
  }
  return lines;
}

test('rotas de palavras não logam o corpo (título e documento ficam fora do log)', async () => {
  const lines = await logsFor({
    method: 'PUT',
    originalUrl: '/api/admin/tenants/me/sermons/11111111-1111-4111-8111-111111111111',
    body: { title: 'Segredo do pregador', document: { type: 'doc', content: [] } },
  });
  const text = JSON.stringify(lines);
  assert.equal(text.includes('Segredo do pregador'), false);
  assert.equal(text.includes('"document"'), false);
  const request = lines.find((l) => l[0] === '[HTTP] request')![1] as Record<string, unknown>;
  assert.equal(request.method, 'PUT');
  assert.equal(request.url, '/api/admin/tenants/me/sermons/11111111-1111-4111-8111-111111111111');
  assert.equal('body' in request, false);
  assert.ok(lines.some((l) => l[0] === '[HTTP] response'));
});

test('as outras rotas continuam logando o corpo, com segredos ocultos', async () => {
  const lines = await logsFor({
    method: 'POST',
    originalUrl: '/api/admin/tenants/me/ministries',
    body: { name: 'Louvor', password: 'x' },
  });
  const request = lines.find((l) => l[0] === '[HTTP] request')![1] as Record<string, unknown>;
  assert.deepEqual(request.body, { name: 'Louvor', password: '[REDACTED]' });
});

test('envio por link: token do link, token do lote e dados de quem envia não vão para o log', async () => {
  const lines = await logsFor({
    method: 'POST',
    originalUrl: '/api/public/tenants/igreja-exemplo/media/upload-links/segredo-do-link/batches?x=1',
    body: { name: 'Paula Ribeiro', contact: '(27) 90000-0000', batchToken: 'segredo-do-lote' },
  });
  const text = JSON.stringify(lines);
  assert.doesNotMatch(text, /segredo|90000|Paula/);
  assert.equal(text.match(/upload-links\/\[REDACTED\]\/batches\?x=1/g)?.length, 2);
});

test('Área do membro e pedidos do site: CPF, nascimento, contato e motivo não vão para o log', async () => {
  for (const originalUrl of [
    '/api/public/tenants/igreja-exemplo/member-area/me/link',
    '/api/public/tenants/igreja-exemplo/Member-Area/me/change-requests',
    '/api/admin/tenants/me/members/site-requests/links/11111111-1111-4111-8111-111111111111/reject',
    '/api/admin/tenants/me/members/11111111-1111-4111-8111-111111111111/site-account',
  ]) {
    const lines = await logsFor({
      method: 'POST',
      originalUrl,
      body: { cpf: '52998224725', birthDate: '1990-05-10', value: 'ana@exemplo.org', reason: 'motivo interno' },
    });
    assert.doesNotMatch(JSON.stringify(lines), /52998224725|1990-05-10|ana@exemplo|motivo/, originalUrl);
  }
});

test('link do aprovador e do acompanhamento: o token e o que a pessoa escreve não vão para o log', async () => {
  for (const [area, tail] of [['approvals', '/decision'], ['requests', '/messages']]) {
    const lines = await logsFor({
      method: 'POST',
      originalUrl: `/api/public/tenants/igreja-exemplo/media/${area}/segredo-do-link${tail}`,
      body: { note: 'Falar com Paula' },
    });
    const text = JSON.stringify(lines);
    assert.doesNotMatch(text, /segredo|Paula/);
    assert.equal(text.split(`${area}/[REDACTED]${tail}`).length - 1, 2);
  }
});
