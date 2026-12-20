import { ConflictException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

export const PERIOD_CLOSED_MESSAGE = 'Período fechado.';

/**
 * Checagem de período fechado. Fechar e reabrir períodos é do Financeiro 4;
 * os demais fluxos só chamam `assertOpen` antes de gravar um lançamento pago.
 */
@Injectable()
export class LedgerPeriodService {
  constructor(private readonly prisma: PrismaService) {}

  /** `true` se existe fechamento (status CLOSED) para a conta no mês da data. */
  async isClosed(
    tenantId: string,
    accountId: string,
    date: Date,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<boolean> {
    const row = await db.ledgerPeriodClose.findFirst({
      where: {
        tenantId,
        accountId,
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        status: 'CLOSED',
      },
      select: { id: true },
    });
    return !!row;
  }

  /** Responde 409 "Período fechado." se alguma das contas estiver fechada no mês da data. Ignora `null`. */
  async assertOpen(
    tenantId: string,
    accountIds: (string | null | undefined)[],
    date: Date | null | undefined,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<void> {
    if (!date) return;
    for (const accountId of new Set(accountIds.filter((x): x is string => !!x))) {
      if (await this.isClosed(tenantId, accountId, date, db)) {
        throw new ConflictException(PERIOD_CLOSED_MESSAGE);
      }
    }
  }
}
