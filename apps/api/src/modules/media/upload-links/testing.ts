import assert from 'node:assert/strict';
import { BadRequestException, type Type, ValidationPipe } from '@nestjs/common';
import { CryptoService } from '../../../common/crypto.service';
import { BatchTokenService } from './batch-token.service';
import { PublicUploadService } from './public-upload.service';

/** Banco e serviços falsos dos testes desta pasta. Só para `*.spec.ts`. */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export const LINK = { id: 'l1', tenantId: 't1', token: 'tok', collectionId: 'c1', title: 'Retiro', message: null, consentText: 'Texto v1', acceptVideo: false, maxFilesPerSender: 2, expiresAt: null, revokedAt: null, notifyEmails: [] as string[] };
export const BATCH = { id: 'b1', tenantId: 't1', uploadLinkId: 'l1', senderName: 'Paula Ribeiro', senderContact: '(27) 90000-0000', consentText: 'Texto v1', consentAt: new Date('2027-01-10T12:00:00Z'), finishedAt: null, notifiedAt: null, createdAt: new Date('2027-01-10T12:00:00Z') };

export type Opts = { link?: Row | null; batch?: Row | null; assets?: Row[]; inReview?: number; mailFails?: boolean };

const cryptoService = new CryptoService({ get: () => 'a'.repeat(64) } as never);

/** Filtro de igualdade, `in`, `not: null` e `lt`: o que os serviços desta pasta usam. */
export function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, want]) => {
    const got = row[key];
    if (want === null || typeof want !== 'object' || want instanceof Date) return got === want;
    if ('in' in want) return want.in.includes(got);
    if ('lt' in want) return got < want.lt;
    if ('not' in want) return got !== want.not;
    throw new Error(`filtro não simulado: ${key}`);
  });
}

/** Linha de arquivo do lote `b1`, com o que o teste não disse. */
export function assetRow(a: Row): Row {
  return { tenantId: 't1', source: 'UPLOAD_LINK', uploadBatchId: 'b1', uploadLinkId: 'l1', status: 'UPLOADING', kind: 'VIDEO', sizeBytes: 1n, processingError: null, createdAt: new Date(0), updatedAt: new Date(0), ...a };
}

export function groupAssets(rows: Row[], { by, where }: Row): Row[] {
  const groups = new Map<string, Row>();
  for (const row of rows.filter((r) => matches(r, where))) {
    const key = by.map((k: string) => row[k]).join('|');
    const g = groups.get(key) ?? { ...Object.fromEntries(by.map((k: string) => [k, row[k]])), _count: { _all: 0 }, _max: { updatedAt: null } };
    g._count._all += 1;
    if (!g._max.updatedAt || row.updatedAt > g._max.updatedAt) g._max.updatedAt = row.updatedAt;
    groups.set(key, g);
  }
  return [...groups.values()];
}

export function make(opts: Opts = {}) {
  const calls = { upload: [] as Row[], batchCreate: [] as Row[], batchUpdates: [] as Row[], batchDelete: [] as Row[], sent: [] as Row[], linkWhere: undefined as Row | undefined };
  const assets = (opts.assets ?? []).map(assetRow);
  const batches: Row[] = opts.batch ? [{ ...BATCH, ...opts.batch }] : [];
  const link = opts.link ?? null;
  const prisma = {
    mediaUploadLink: { findFirst: async ({ where }: Row) => ((calls.linkWhere = where), link && matches(link, where) ? link : null) },
    mediaUploadBatch: {
      create: async (args: Row) => (calls.batchCreate.push(args), { id: 'b-novo', ...args.data }),
      findFirst: async ({ where, include }: Row) => {
        const found = batches.find((b) => matches(b, where));
        return found ? { ...found, ...(include ? { uploadLink: link, tenant: { name: 'Igreja Exemplo' } } : {}) } : null;
      },
      findMany: async ({ where }: Row) => batches.filter((b) => matches(b, where)).map((b) => ({ ...b })),
      updateMany: async (args: Row) => {
        const hit = batches.filter((b) => matches(b, args.where));
        for (const b of hit) Object.assign(b, args.data);
        if (hit.length) calls.batchUpdates.push(args);
        return { count: hit.length };
      },
      deleteMany: async (args: Row) => {
        calls.batchDelete.push(args);
        batches.splice(0, batches.length, ...batches.filter((b) => !matches(b, args.where)));
        return { count: 1 };
      },
    },
    mediaAsset: {
      count: async ({ where }: Row) =>
        opts.inReview !== undefined && !where.uploadBatchId ? opts.inReview : assets.filter((a) => matches(a, where)).length,
      aggregate: async ({ where }: Row) => {
        const hit = assets.filter((a) => matches(a, where));
        return { _count: { _all: hit.length }, _sum: { sizeBytes: hit.length ? hit.reduce((s, a) => s + a.sizeBytes, 0n) : null } };
      },
      findFirst: async ({ where }: Row) => assets.find((a) => matches(a, where)) ?? null,
      findMany: async ({ where }: Row) => assets.filter((a) => matches(a, where)).map((a) => ({ ...a })),
      groupBy: async (args: Row) => groupAssets(assets, args),
    },
  };
  const tenants = {
    findBySlugOrThrow: async (slug: string) => {
      assert.equal(slug, 'igreja');
      return { id: 't1', slug, name: 'Igreja Exemplo' };
    },
  };
  const record = (method: string, result: unknown) => async (ctx: Row, assetId: unknown) => {
    calls.upload.push({ method, ctx, assetId: typeof assetId === 'string' ? assetId : undefined });
    return result;
  };
  const uploads = {
    begin: record('begin', { assetId: 'novo', mode: 'single', uploadUrl: 'https://r2.exemplo/put', expiresAt: '2027-01-10T13:00:00Z' }),
    parts: record('parts', { urls: [], uploaded: [] }),
    complete: record('complete', { id: 'a1', status: 'PROCESSING' }),
    poster: record('poster', { id: 'a1' }),
    cancel: async (ctx: Row, assetId: string) => {
      calls.upload.push({ method: 'cancel', ctx, assetId });
      assets.splice(0, assets.length, ...assets.filter((a) => a.id !== assetId));
    },
  };
  const mailer = {
    send: async (message: Row) => {
      if (opts.mailFails) throw new Error('SMTP fora do ar');
      calls.sent.push(message);
    },
  };
  const config = { get: (key: string) => (key === 'ADMIN_WEB_BASE_URL' ? 'https://painel.exemplo' : undefined) };
  const batchTokens = new BatchTokenService(cryptoService);
  const deps = [prisma, tenants, uploads, batchTokens, mailer, config];
  const svc = new PublicUploadService(...(deps as unknown as ConstructorParameters<typeof PublicUploadService>));
  return { svc, calls, assets, batches, uploads, token: batchTokens.issue({ batchId: 'b1', linkId: 'l1' }) };
}

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
});

/** Mensagens de erro do corpo, como a API responderia; `null` se passou. */
export async function messages(metatype: Type<unknown>, body: unknown): Promise<string[] | null> {
  try {
    await pipe.transform(body, { type: 'body', metatype });
  } catch (err) {
    assert.ok(err instanceof BadRequestException);
    return (err.getResponse() as { message: string[] }).message;
  }
  return null;
}
