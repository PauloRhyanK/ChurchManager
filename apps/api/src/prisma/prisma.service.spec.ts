import assert from 'node:assert/strict';
import test from 'node:test';
import { PrismaService } from './prisma.service';

type EngineConfig = {
  transactionOptions: { maxWait: number; timeout: number };
};

test('transações interativas toleram o disco lento da VPS (padrão do Prisma: 2 s e 5 s)', () => {
  const prisma = new PrismaService();
  // O Prisma não expõe a configuração por API pública.
  const { transactionOptions } = (
    prisma as unknown as { _engineConfig: EngineConfig }
  )._engineConfig;
  assert.equal(transactionOptions.maxWait, 10_000);
  assert.equal(transactionOptions.timeout, 20_000);
});
