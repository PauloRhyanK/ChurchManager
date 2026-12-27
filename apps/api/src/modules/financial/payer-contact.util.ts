import { Prisma } from '@prisma/client';

type Db = Pick<Prisma.TransactionClient, 'financialPayerProfile'>;

export interface PayerContact {
  name: string;
  email: string;
  phone: string | null;
  asaasCustomerId?: string;
}

/**
 * Troca o contato do pagador só enquanto o CPF não tem pagamento feito. Depois disso
 * o cadastro é de quem pagou, e quem informa um CPF não prova que é o dono dele.
 * `exceptPaymentId`: a cobrança em curso, que não conta como histórico.
 * A condição vai no próprio UPDATE. Devolve `false` quando o cadastro foi mantido.
 */
export async function replaceContactWithoutHistory(
  db: Db,
  profile: { id: string },
  contact: PayerContact,
  exceptPaymentId?: string,
): Promise<boolean> {
  const { count } = await db.financialPayerProfile.updateMany({
    where: {
      id: profile.id,
      transactions: {
        none: {
          status: 'CONFIRMED',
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
  return count > 0;
}
