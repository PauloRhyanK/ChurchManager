import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dbTest, newChurch, services } from '../../testing/gestao-db';
import { CotasOverviewService } from './cotas-overview.service';

dbTest('a contribuição das fotos não conta como cota paga nem põe a pessoa na lista das cotas', async () => {
  const c = services();
  const { tenantId } = await newChurch(c);
  const payer = async (cpf: string, name: string, types: [string, Date][]) => {
    const { id: payerProfileId } = await c.prisma.financialPayerProfile.create({ data: { tenantId, cpf, name, email: 'p@exemplo.test' } });
    for (const [type, createdAt] of types) {
      await c.prisma.financialTransaction.create({
        data: { tenantId, payerProfileId, type, createdAt, status: 'CONFIRMED', amountCents: 2000, asaasPaymentId: `pay_${randomUUID()}` },
      });
    }
  };
  const old = new Date(Date.now() - 90 * 86_400_000);
  await payer('52998224725', 'Ana Souza', [['SUBSCRIPTION', old], ['MEDIA_PHOTO_PACKAGE', new Date()]]);
  await payer('11144477735', 'Bia Lima', [['MEDIA_PHOTO_PACKAGE', new Date()]]);
  const out = await new CotasOverviewService(c.prisma).listForTenant(tenantId, 1, 20);
  assert.deepEqual([out.total, out.items.map((i) => [i.name, i.quotaStatus])], [1, [['Ana Souza', 'OVERDUE']]]);
});
