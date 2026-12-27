import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser } from '../../auth/auth-user';
import { MediaAccessGuard } from '../access/media-access.guard';
import { BATCH, LINK, type Row, assetRow, groupAssets, matches, messages } from './testing';
import { UploadBatchesController } from './upload-batches.controller';
import { UploadBatchesService } from './upload-batches.service';
import { ListUploadBatchesQueryDto, ReviewUploadBatchDto } from './upload-links.dto';

const member = (permissions: object) =>
  ({ userId: 'u1', tenantId: 't1', tenantSlug: 'igreja-exemplo', email: 'ana@exemplo.org', role: 'TENANT_MEMBER', permissions }) as unknown as AuthUser;
const TEAM = member({ MEDIA: 'EDIT' });
const ADMIN = member({ MEDIA: 'EDIT', MEDIA_ADMIN: 'EDIT' });

type Opts = { batch?: Row | null; batches?: Row[]; assets?: Row[]; inUse?: string[]; failAtBlock?: number; finishesOnCancel?: boolean; onDelete?: (key: string, assets: Row[]) => void };

function make(opts: Opts) {
  const calls = { batchWhere: undefined as Row | undefined, moderation: [] as Row[], purged: [] as string[], keys: [] as string[], upload: [] as Row[], batchDelete: [] as Row[], closed: [] as Row[], audit: [] as Row[], covers: [] as Row[] };
  const full = (b: Row) => ({ ...BATCH, uploadLink: { ...LINK, collection: { id: 'c1', name: 'Retiro' } }, ...b });
  const batches = (opts.batches ?? (opts.batch ? [opts.batch] : [])).map(full);
  const assets = (opts.assets ?? []).map((a) => assetRow({ title: a.id, storageKey: `k/${a.id}`, thumbKey: `t/${a.id}`, webKey: null, watermarkKey: null, ...a }));
  const prisma: Row = {
    mediaUploadBatch: {
      findFirst: async ({ where }: Row) => ((calls.batchWhere = where), batches.find((b) => matches(b, where)) ?? null),
      findMany: async ({ where }: Row) => batches.filter((b) => matches(b, where)),
      deleteMany: async (args: Row) => (calls.batchDelete.push(args), { count: 1 }),
      updateMany: async (args: Row) => (calls.closed.push({ ...args, antes: calls.keys.length }), { count: 1 }),
    },
    mediaAsset: {
      groupBy: async (args: Row) => groupAssets(assets, args),
      findMany: async ({ where, take }: Row) => {
        // Só `assetsInUse` filtra por relações, com `OR`.
        const { OR, ...rest } = where;
        return assets.filter((a) => matches(a, rest) && (!OR || opts.inUse?.includes(a.id))).slice(0, take).map((a) => ({ ...a }));
      },
      deleteMany: async ({ where }: Row) => {
        const gone = assets.filter((a) => matches(a, where));
        calls.purged.push(...gone.map((a) => a.id));
        assets.splice(0, assets.length, ...assets.filter((a) => !gone.includes(a)));
        return { count: gone.length };
      },
    },
    mediaCollection: { updateMany: async (args: Row) => (calls.covers.push(args), { count: 0 }) },
  };
  prisma.$transaction = async (fn: (tx: Row) => unknown) => fn(prisma);
  const library = {
    batch: async (_user: AuthUser, dto: Row) => {
      if (opts.failAtBlock === calls.moderation.length) throw new ConflictException('O arquivo foi alterado por outra pessoa.');
      calls.moderation.push(dto);
      return { updated: dto.ids.length };
    },
  };
  const uploads = {
    cancel: async (ctx: Row, assetId: string) => {
      calls.upload.push({ method: 'cancel', ctx, assetId });
      if (opts.finishesOnCancel) {
        for (const a of assets) if (a.id === assetId) a.status = 'PROCESSING';
        throw new ConflictException('Este envio já foi concluído.');
      }
      assets.splice(0, assets.length, ...assets.filter((a) => a.id !== assetId));
    },
  };
  const deps = [
    prisma,
    { toDtoMany: async (rows: Row[]) => rows.map((a) => ({ id: a.id, urls: { thumb: a.thumbKey && `https://r2.exemplo/${a.thumbKey}` } })) },
    library,
    uploads,
    {
      deletePrivateObject: async (key: string) => {
        calls.keys.push(key);
        opts.onDelete?.(key, assets);
      },
    },
    { record: async (input: Row) => void calls.audit.push(input) },
  ];
  return { svc: new UploadBatchesService(...(deps as unknown as ConstructorParameters<typeof UploadBatchesService>)), calls };
}

test('contato de quem enviou só para a coordenação; lote de outra igreja é 404', async () => {
  assert.deepEqual([(await make({ batch: BATCH }).svc.get(TEAM, 'b1')).senderContact, (await make({ batch: BATCH }).svc.get(ADMIN, 'b1')).senderContact], [null, '(27) 90000-0000']);
  const fora = make({ batch: null });
  await assert.rejects(() => fora.svc.get(ADMIN, 'b1'), NotFoundException);
  assert.deepEqual(fora.calls.batchWhere, { id: 'b1', tenantId: 't1' });
});
test('aprovar tudo: só o que está em moderação, em blocos de até 200, com a quantidade na auditoria; recusar exige motivo', async () => {
  const assets = [...Array.from({ length: 450 }, (_, i) => ({ id: `r${i}`, status: 'IN_REVIEW' })), { id: 'ok', status: 'ACTIVE' }];
  const { svc, calls } = make({ batch: BATCH, assets });
  assert.deepEqual(await svc.review(TEAM, 'b1', { decision: 'APPROVE', usage: 'PUBLISHABLE' }), { updated: 450 });
  assert.deepEqual([calls.moderation.map((c) => c.ids.length), calls.moderation.some((c) => c.ids.includes('ok'))], [[200, 200, 50], false]);
  assert.deepEqual(calls.audit.map((a) => [a.entityType, a.action, a.meta]), [['MediaUploadBatch', 'APPROVE', { count: 450 }]]);
  for (const body of [{ decision: 'REJECT' }, { decision: 'REJECT', reason: '  ' }]) assert.ok(await messages(ReviewUploadBatchDto, body));
  assert.equal(await messages(ReviewUploadBatchDto, { decision: 'REJECT', reason: 'Fora do tema' }), null);
});
test('apagar o lote: em uso responde 409 e nada some; senão somem arquivos e registro, e a auditoria guarda nome e quantidade, nunca o contato', async () => {
  const assets = [{ id: 'a1', title: 'IMG_1', status: 'ACTIVE' }, { id: 'a2', title: 'IMG_2', status: 'IN_REVIEW' }, { id: 'a3', title: 'IMG_3', status: 'UPLOADING' }];
  const preso = make({ batch: BATCH, assets, inUse: ['a1'] });
  await assert.rejects(() => preso.svc.remove(ADMIN, 'b1'), (e: unknown) => e instanceof ConflictException && JSON.stringify(e.getResponse()).includes('IMG_1'));
  assert.equal(preso.calls.purged.length + preso.calls.upload.length + preso.calls.batchDelete.length + preso.calls.audit.length, 0);
  const { svc, calls } = make({ batch: BATCH, assets });
  assert.deepEqual(await svc.remove(ADMIN, 'b1'), { deleted: 3 });
  assert.deepEqual([calls.purged.sort(), calls.upload.map((c) => [c.method, c.assetId]), calls.batchDelete.length], [['a1', 'a2'], [['cancel', 'a3']], 1]);
  assert.deepEqual([calls.audit[0].action, calls.audit[0].before, /90000/.test(JSON.stringify(calls.audit))], ['DELETE', { senderName: 'Paula Ribeiro', count: 3 }, false]);
});
test('apagar lote exige MEDIA_ADMIN EDIT (guard real, no estilo de apps/api/src/modules/access/permissions.guard.spec.ts)', () => {
  const ctx = (user: AuthUser) => ({ getClass: () => UploadBatchesController, getHandler: () => UploadBatchesController.prototype.remove, switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as never;
  const guard = new MediaAccessGuard(new Reflector());
  assert.throws(() => guard.canActivate(ctx(TEAM)), ForbiddenException);
  assert.equal(guard.canActivate(ctx(ADMIN)), true);
});
test('lista: pendentes primeiro, depois os mais novos; lote sem arquivo não aparece; contagens e miniaturas', async () => {
  const at = (d: number) => new Date(Date.UTC(2027, 0, d));
  const batches = [{ id: 'novo', createdAt: at(9) }, { id: 'velho', createdAt: at(1) }, { id: 'meio', createdAt: at(5) }, { id: 'vazio', createdAt: at(8) }];
  const assets = [
    { id: 'n1', uploadBatchId: 'novo', status: 'ACTIVE' }, { id: 'n2', uploadBatchId: 'novo', status: 'FAILED', thumbKey: null },
    ...Array.from({ length: 5 }, (_, i) => ({ id: `v${i}`, uploadBatchId: 'velho', status: 'IN_REVIEW' })),
    { id: 'm1', uploadBatchId: 'meio', status: 'REJECTED' }, { id: 'm2', uploadBatchId: 'meio', status: 'UPLOADING', thumbKey: null },
    { id: 'x', uploadBatchId: 'vazio', source: 'REQUEST' },
  ];
  const { svc } = make({ batches, assets });
  const all = await svc.list(TEAM, { page: 1, limit: 20 } as never);
  assert.deepEqual([all.items.map((b) => b.id), all.total], [['velho', 'novo', 'meio'], 3]);
  assert.deepEqual(all.items[1].counts, { uploading: 0, processing: 0, inReview: 0, approved: 1, rejected: 0, failed: 1 });
  assert.deepEqual([all.items[0].thumbs.length, all.items[1].thumbs], [4, ['https://r2.exemplo/t/n1']]);
  assert.deepEqual((await svc.list(TEAM, { page: 1, limit: 20, pending: true } as never)).items.map((b) => b.id), ['velho']);
  assert.deepEqual((await svc.list(TEAM, { page: 2, limit: 2 } as never)).items.map((b) => b.id), ['meio']);
  assert.equal(JSON.stringify(all).includes('k/'), false, 'nenhuma chave de storage na resposta');
});
test('pending: só o texto true liga', async () => {
  const { ValidationPipe } = await import('@nestjs/common');
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } });
  const read = async (pending: string) => (await pipe.transform({ pending }, { type: 'query', metatype: ListUploadBatchesQueryDto })).pending;
  assert.deepEqual([await read('true'), await read('false'), await read('')], [true, false, false]);
});
test('aprovar com etiquetas, uso e coleção; bloco que falha audita só o que valeu; nada em moderação não audita', async () => {
  const assets = Array.from({ length: 250 }, (_, i) => ({ id: `r${i}`, status: 'IN_REVIEW' }));
  const ok = make({ batch: BATCH, assets: assets.slice(0, 2) });
  await ok.svc.review(TEAM, 'b1', { decision: 'APPROVE', usage: 'PUBLISHABLE', collectionId: 'c2', tagNames: ['retiro'] });
  assert.deepEqual(ok.calls.moderation, [
    { ids: ['r0', 'r1'], action: 'ADD_TAGS', tagNames: ['retiro'] },
    { ids: ['r0', 'r1'], action: 'APPROVE', collectionId: 'c2', usage: 'PUBLISHABLE' },
  ]);
  const falha = make({ batch: BATCH, assets, failAtBlock: 1 });
  await assert.rejects(() => falha.svc.review(TEAM, 'b1', { decision: 'REJECT', reason: 'Fora do tema' }), ConflictException);
  assert.deepEqual(falha.calls.audit.map((a) => [a.action, a.meta]), [['REJECT', { count: 200 }]]);
  const nada = make({ batch: BATCH, assets: [{ id: 'a1', status: 'ACTIVE' }] });
  assert.deepEqual([await nada.svc.review(TEAM, 'b1', { decision: 'APPROVE' }), nada.calls.audit.length], [{ updated: 0 }, 0]);
});
test('apagar: some todo objeto do arquivo, a capa da coleção é solta e o envio que terminou no meio também sai', async () => {
  const { svc, calls } = make({ batch: BATCH, assets: [{ id: 'a1', status: 'ACTIVE', webKey: 'w/a1', watermarkKey: 'm/a1' }, { id: 'a3', status: 'UPLOADING', thumbKey: null }], finishesOnCancel: true });
  assert.deepEqual(await svc.remove(ADMIN, 'b1'), { deleted: 2 });
  assert.deepEqual([calls.keys.sort(), calls.purged.sort()], [['k/a1', 'k/a3', 'm/a1', 't/a1', 'w/a1'], ['a1', 'a3']]);
  assert.deepEqual(calls.covers.map((c) => c.where), [['a1'], ['a3']].map((ids) => ({ tenantId: 't1', coverAssetId: { in: ids } })));
});
test('apagar com o lote ainda em uso: fecha antes de apagar, e o que chega ou termina de processar no meio também sai', async () => {
  const { svc, calls } = make({
    batch: BATCH,
    assets: [{ id: 'a1', status: 'PROCESSING', thumbKey: null }],
    onDelete: (key, assets) => {
      if (key !== 'k/a1' || assets.length > 1) return;
      // O processamento termina e um envio aberto antes do fechamento chega ao fim.
      Object.assign(assets[0], { status: 'IN_REVIEW', thumbKey: 't/a1' });
      assets.push(assetRow({ id: 'a9', status: 'IN_REVIEW', storageKey: 'k/a9', thumbKey: null, webKey: null, watermarkKey: null }));
    },
  });
  assert.deepEqual(await svc.remove(ADMIN, 'b1'), { deleted: 2 });
  assert.deepEqual([calls.closed[0]?.where, calls.closed[0]?.antes], [{ id: 'b1', tenantId: 't1', finishedAt: null }, 0]);
  assert.ok(calls.closed[0].data.finishedAt instanceof Date);
  assert.deepEqual([[...new Set(calls.keys)].sort(), calls.purged.sort(), calls.batchDelete.length], [['k/a1', 'k/a9', 't/a1'], ['a1', 'a9'], 1]);
});
