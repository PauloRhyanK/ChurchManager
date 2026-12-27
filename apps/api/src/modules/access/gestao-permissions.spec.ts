import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Reflector } from '@nestjs/core';
import { routesOf, type RouteInfo } from '../../testing/route-permissions';
import { PermissionsGuard } from './permissions.guard';

const MODULES = join(__dirname, '..');

async function routes(): Promise<RouteInfo[]> {
  const out: RouteInfo[] = [];
  for (const area of ['ledger', 'members', 'cells', 'schedules']) {
    for (const f of readdirSync(join(MODULES, area), { recursive: true }) as string[]) {
      if (!f.endsWith('.controller.ts')) continue;
      const mod = (await import(join(MODULES, area, f))) as Record<string, unknown>;
      for (const c of Object.values(mod)) if (typeof c === 'function') out.push(...routesOf(c as never));
    }
  }
  return out;
}
const key = (r: RouteInfo) => `${r.method} ${r.path}`;
/** Área do membro: só o servidor do site chama, com o segredo e a conta da pessoa no lugar do login do painel. */
const isMemberArea = (r: RouteInfo) => /^public\/tenants\/:slug\/member-area\/me(\/|$)/.test(r.path);

test('toda rota da Área do membro exige o segredo do site e a conta da pessoa', async () => {
  const area = (await routes()).filter(isMemberArea);
  assert.equal(area.length, 13);
  for (const r of area) {
    assert.ok(r.guards.includes('ParticipantSecretGuard') && r.guards.includes('SiteIdentityGuard'), key(r));
  }
});

test('toda rota da gestão exige login e permissão; as públicas são só estas', async () => {
  const all = await routes();
  assert.ok(all.length > 200, `controllers encontrados: ${all.length} rotas`);
  const open = all.filter((r) => !r.guards.length).map(key).sort();
  assert.deepEqual(open, [
    'GET public/schedules/confirm/:token',
    'GET public/tenants/:slug/cells',
    'GET public/tenants/:slug/cells/:id',
    'POST public/schedules/confirm/:token',
  ]);
  const noLevel = all.filter((r) => r.guards.length && !r.permission && !isMemberArea(r));
  assert.deepEqual(noLevel.map((r) => [r.path.split('/').slice(-2).join('/'), r.guards.includes('MemberLookupGuard')]), [['members/lookup', true]]);
});

test('escrita exige EDIT, menos o que a pessoa faz na própria escala', async () => {
  const loose = (await routes()).filter((r) => r.guards.length && !isMemberArea(r) && r.method !== 'GET' && !r.permission?.endsWith(':EDIT'));
  assert.ok(loose.length > 0);
  for (const r of loose) assert.match(r.path, /schedules\/mine\//, key(r));
});

test('dinheiro sensível exige a administração do financeiro', async () => {
  const all = await routes();
  const need = [
    'period-closes/close', 'period-closes/reopen', 'approvals/:id/approve', 'approvals/:id/reject', 'remittance/generate',
    'cash-counts/:id/post', 'cash-counts/:id/cancel-posted', 'bridge/backfill', 'ledger/settings', 'remittance/config',
  ];
  for (const suffix of need) {
    const r = all.find((x) => x.method !== 'GET' && x.path.endsWith(suffix));
    assert.equal(r?.permission, 'FINANCIAL_ADMIN:EDIT', suffix);
  }
});

test('o reconhecimento facial exige edição de Membros: líder só com Células ou Escalas é barrado', async () => {
  const { MembersFaceController } = await import('../members/face/members-face.controller');
  const guard = new PermissionsGuard(new Reflector());
  const can = (permissions: Record<string, string>) => {
    const ctx = {
      getHandler: () => MembersFaceController.prototype.identify,
      getClass: () => MembersFaceController,
      switchToHttp: () => ({ getRequest: () => ({ user: { role: 'STAFF', permissions } }) }),
    };
    return guard.canActivate(ctx as never);
  };
  assert.throws(() => can({ CELLS: 'EDIT', SCHEDULES: 'EDIT', MEMBERS: 'VIEW' }), /permissão/);
  assert.equal(can({ MEMBERS: 'EDIT' }), true);
});
