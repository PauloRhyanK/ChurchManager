import assert from 'node:assert/strict';
import test from 'node:test';
import type { MemberConsentPurpose } from '@prisma/client';
import { MembersConsentsService } from './members-consents.service';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MEMBER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CONSENT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const USER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

/** O serviço sobre um consentimento vigente; `order` anota o que rodou, na ordem. */
function build(purpose: MemberConsentPurpose) {
  const order: string[] = [];
  const consent = { id: CONSENT, tenantId: TENANT, memberId: MEMBER, purpose, revokedAt: null as Date | null };
  const tx = {
    memberConsent: { update: async ({ data }: { data: Partial<typeof consent> }) => Object.assign(consent, data) },
  };
  const prisma = {
    memberConsent: { findFirst: async () => ({ ...consent }) },
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => (order.push('tx'), fn(tx)),
  };
  const nothing = { record: async () => {}, add: async () => {} };
  const service = new MembersConsentsService(prisma as never, nothing as never, {} as never, nothing as never, {} as never);
  return { service, order, consent };
}

test('revoke chama o tratador da finalidade antes de gravar, e só o dela', async () => {
  const { service, order } = build('PHOTO_SEARCH');
  service.registerRevokeHandler('PHOTO_SEARCH', async (ctx) => void order.push(`handler:${ctx.memberId}:${ctx.consentId}`));
  service.registerRevokeHandler('IMAGE', async () => void order.push('outra finalidade'));
  await service.revoke(TENANT, { id: USER }, MEMBER, CONSENT, null);
  assert.deepEqual(order, [`handler:${MEMBER}:${CONSENT}`, 'tx']);
});

test('tratador que falha impede a revogação', async () => {
  const { service, order, consent } = build('PHOTO_SEARCH');
  service.registerRevokeHandler('PHOTO_SEARCH', async () => {
    throw new Error('storage fora');
  });
  await assert.rejects(() => service.revoke(TENANT, { id: USER }, MEMBER, CONSENT, null), /storage fora/);
  assert.deepEqual([order, consent.revokedAt], [[], null]);
});

test('a retirada feita pela própria pessoa, sem usuário do painel, passa pelo mesmo tratador', async () => {
  const { service, order } = build('PHOTO_SEARCH');
  service.registerRevokeHandler('PHOTO_SEARCH', async (ctx) => void order.push(`handler:${ctx.actor.name}`));
  await service.revokeWithoutUser(TENANT, MEMBER, CONSENT, { reason: 'pedido', actorName: 'Membro, pelo site' });
  assert.deepEqual(order, ['handler:Membro, pelo site', 'tx']);
});
