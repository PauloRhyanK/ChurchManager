import { Prisma } from '@prisma/client';
import { PAID_OR_AFTER_STATUSES } from './asaas-payment-status';

type Db = Pick<
  Prisma.TransactionClient,
  'financialPayerProfile' | 'financialContributorAccessToken'
>;

export interface PayerContact {
  name: string;
  email: string;
  phone: string | null;
  asaasCustomerId?: string;
}

/**
 * Troca o contato do pagador só enquanto o CPF não tem pagamento feito. Depois disso o
 * e-mail dá acesso ao histórico, e quem informa um CPF não prova que é o dono dele.
 * `exceptPaymentId`: a cobrança em curso, que não conta como histórico.
 * A condição vai no próprio UPDATE. Devolve `false` quando o cadastro foi mantido.
 */
export async function replaceContactWithoutHistory(
  db: Db,
  profile: { id: string; tenantId: string; cpf: string; email: string },
  contact: PayerContact,
  exceptPaymentId?: string,
): Promise<boolean> {
  const { count } = await db.financialPayerProfile.updateMany({
    where: {
      id: profile.id,
      transactions: {
        none: {
          status: { in: [...PAID_OR_AFTER_STATUSES] },
          ...(exceptPaymentId
            ? {
                OR: [
                  { asaasPaymentId: null },
                  { asaasPaymentId: { not: exceptPaymentId } },
                ],
              }
            : {}),
        },
      },
    },
    data: contact,
  });
  if (count > 0) {
    await expireLinksOfOldEmail(db, profile, contact.email);
  }
  return count > 0;
}

/** Link de acesso já enviado ao e-mail anterior deixa de valer. */
export async function expireLinksOfOldEmail(
  db: Db,
  profile: { tenantId: string; cpf: string; email: string },
  nextEmail: string,
): Promise<void> {
  if (profile.email === nextEmail) return;
  await db.financialContributorAccessToken.updateMany({
    where: { tenantId: profile.tenantId, cpf: profile.cpf, usedAt: null },
    data: { usedAt: new Date() },
  });
}
