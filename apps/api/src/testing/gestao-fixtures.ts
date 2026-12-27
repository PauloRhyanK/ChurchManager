/** Montagens curtas de dados fictícios para os testes de integração da Gestão da igreja. */
import type { ScaleVolunteeringStatus } from '@prisma/client';
import type { Church, Ctx } from './gestao-db';

export const inDays = (days: number, hour = 19): Date => {
  const d = new Date(Date.now() + days * 86_400_000);
  // Hora local de São Paulo (UTC-3).
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour + 3));
};
export const day = (d: Date) => new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);

export async function newMinistry(c: Ctx, ch: Church, name = 'Ministério Exemplo') {
  return c.prisma.ministry.create({ data: { tenantId: ch.tenantId, name } });
}

/** Evento com a escala de um ministério e uma vaga por função. */
export async function newScale(
  c: Ctx,
  ch: Church,
  o: { roles: string[]; min?: number; max?: number; startsAt?: Date; endsAt?: Date | null; ministryId?: string; roleIds?: Record<string, string> },
) {
  const { tenantId } = ch;
  const ministryId = o.ministryId ?? (await newMinistry(c, ch)).id;
  const startsAt = o.startsAt ?? inDays(7);
  const ev = await c.prisma.scaleEvent.create({ data: { tenantId, name: 'Culto Exemplo', startsAt, endsAt: o.endsAt ?? null } });
  const sched = await c.prisma.scaleEventSchedule.create({ data: { tenantId, eventId: ev.id, ministryId } });
  const roleIds: Record<string, string> = { ...(o.roleIds ?? {}) };
  const slotIds: Record<string, string> = {};
  for (const [i, name] of o.roles.entries()) {
    roleIds[name] ??= (await c.prisma.scaleRole.create({ data: { tenantId, ministryId, name } })).id;
    slotIds[name] = (
      await c.prisma.scaleSlot.create({
        data: { tenantId, scheduleId: sched.id, roleId: roleIds[name], minVolunteers: o.min ?? 1, maxVolunteers: o.max ?? 1, sortOrder: i },
      })
    ).id;
  }
  return {
    eventId: ev.id,
    startsAt,
    ministryId,
    scheduleId: sched.id,
    roleIds,
    slotIds,
    /** Cadastra a pessoa como voluntária da função. */
    volunteer: (memberId: string, role: string, priority = 3) =>
      c.prisma.scaleVolunteerRole.create({ data: { tenantId, memberId, roleId: roleIds[role], priority, status: 'VALIDATED' } }),
    schedule: (memberId: string, role: string, status: ScaleVolunteeringStatus = 'CONFIRMED') =>
      c.prisma.scaleVolunteering.create({
        data: { tenantId, eventId: ev.id, scheduleId: sched.id, slotId: slotIds[role], roleId: roleIds[role], memberId, status },
      }),
  };
}

/** Plano de contas padrão, duas contas bancárias e uma do Asaas; mês de referência fixo e passado. */
export async function newLedger(c: Ctx, ch: Church) {
  const { tenantId, userId } = ch;
  await c.categories.applyDefaultTemplate(tenantId, userId);
  const cats = await c.prisma.ledgerCategory.findMany({ where: { tenantId, systemKey: { not: null } }, select: { id: true, systemKey: true } });
  const account = (name: string, kind: 'BANK' | 'CASH' | 'GATEWAY', openingBalanceCents = 0) =>
    c.accounts.create(tenantId, userId, { name, kind, openingBalanceCents, openingBalanceDate: '2026-01-01' });
  const bank = await account('Banco Exemplo', 'BANK', 100_000);
  const savings = await account('Poupança Exemplo', 'BANK');
  const gateway = await account('Recebimentos on-line', 'GATEWAY');
  const cat = (key: string) => {
    const id = cats.find((x) => x.systemKey === key)?.id;
    if (!id) throw new Error(`Categoria ${key} não existe no plano padrão`);
    return id;
  };
  return {
    bank: bank.id,
    savings: savings.id,
    gateway: gateway.id,
    cat,
    account,
    income: (amountCents: number, paidAt: string, extra: Record<string, unknown> = {}) =>
      c.entries
        .create(tenantId, userId, { kind: 'INCOME', description: 'Oferta', amountCents, competenceDate: paidAt, accountId: bank.id, categoryId: cat('income.tithes'), paid: { paidAt }, ...extra })
        .then((r) => r.entry),
    expense: (amountCents: number, dueDate: string, extra: Record<string, unknown> = {}) =>
      c.entries
        .create(tenantId, userId, { kind: 'EXPENSE', description: 'Conta de água', amountCents, competenceDate: dueDate, dueDate, accountId: bank.id, categoryId: cat('expense.occupancy.water'), ...extra })
        .then((r) => r.entry),
    balance: (id: string) => c.accounts.balanceOf(tenantId, id),
  };
}
