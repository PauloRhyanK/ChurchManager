import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * O disco da VPS trava por segundos: transações de poucos comandos já levaram
 * de 6 a 39 s, acima do padrão do Prisma (2 s para começar, 5 s para terminar),
 * e falharam com P2028 (webhook do Asaas, edição de evento e de ingresso).
 * Vale para toda transação interativa que não passe as próprias opções.
 */
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 20_000 };

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    super({ transactionOptions: TRANSACTION_OPTIONS });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
