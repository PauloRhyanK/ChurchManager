import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { BadRequestException, ConflictException, NotFoundException, ValidationPipe } from '@nestjs/common';
import { CreateUploadLinkDto, UpdateUploadLinkDto } from './upload-links.dto';
import { UploadLinksService } from './upload-links.service';

const USER = { userId: 'u1', tenantId: 't1', tenantSlug: 'igreja-exemplo', email: 'ana@exemplo.org' } as never;
const BODY = { collectionId: 'c1', title: 'Fotos do retiro', consentText: 'Texto' };
const TOKEN = 'token-secreto-do-link';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

function make(opts: { collection?: Row | null; link?: Row | null; batches?: number } = {}) {
  const calls: { linkCreate: Row[]; updates: Row[]; deletes: Row[]; audit: Row[]; collectionWhere?: Row; linkWhere?: Row } = {
    linkCreate: [], updates: [], deletes: [], audit: [],
  };
  let link: Row | null = opts.link
    ? {
        id: 'l1', tenantId: 't1', token: TOKEN, collectionId: 'c1', title: 'Fotos', message: null, consentText: 'Texto',
        acceptVideo: true, maxFilesPerSender: 200, expiresAt: null, revokedAt: null, notifyEmails: [], createdById: 'u1',
        createdByName: 'Ana', createdAt: new Date('2027-01-01T00:00:00Z'), collection: { id: 'c1', name: 'Retiro' }, ...opts.link,
      }
    : null;
  const find = async ({ where }: Row) => {
    calls.linkWhere = where;
    return link && where.tenantId === link.tenantId ? link : null;
  };
  const prisma: Row = {
    tenant: { findUnique: async () => ({ name: 'Igreja Exemplo' }) },
    adminUser: { findUnique: async () => ({ name: 'Ana', email: 'ana@exemplo.org' }) },
    mediaCollection: { findFirst: async ({ where }: Row) => ((calls.collectionWhere = where), opts.collection ?? null) },
    mediaUploadLink: {
      create: async (args: Row) => {
        calls.linkCreate.push(args);
        return { id: 'l1', revokedAt: null, createdAt: new Date(), collection: { id: 'c1', name: 'Retiro' }, ...args.data };
      },
      findFirst: find,
      findFirstOrThrow: find,
      updateMany: async (args: Row) => {
        calls.updates.push(args);
        link = { ...link, ...args.data };
        return { count: 1 };
      },
      deleteMany: async (args: Row) => {
        calls.deletes.push(args);
        return { count: opts.batches ? 0 : 1 };
      },
    },
    mediaUploadBatch: { groupBy: async () => [{ uploadLinkId: 'l1', _count: { _all: 2 } }] },
    mediaAsset: {
      groupBy: async () => [
        { uploadLinkId: 'l1', status: 'IN_REVIEW', _count: { _all: 3 } },
        { uploadLinkId: 'l1', status: 'ACTIVE', _count: { _all: 4 } },
      ],
    },
  };
  prisma.$transaction = async (fn: (tx: Row) => unknown) => fn(prisma);
  const svc = new UploadLinksService(
    prisma as never,
    { record: async (input: Row) => void calls.audit.push(input) } as never,
    { get: (key: string) => (key === 'ADMIN_WEB_BASE_URL' ? 'https://painel.exemplo' : undefined) } as never,
  );
  return { svc, calls };
}

test('criar link: só coleção MANUAL da igreja; o endereço é o da página de envio; fica na auditoria', async () => {
  for (const type of ['BRAND', 'TASK', 'ALBUM']) await assert.rejects(() => make({ collection: { id: 'c1', type } }).svc.create(USER, BODY), BadRequestException, type);
  const { svc, calls } = make({ collection: { id: 'c1', type: 'MANUAL', name: 'Retiro' } }), link = await svc.create(USER, BODY), data = calls.linkCreate[0].data;
  assert.match(data.token, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual([link.url, link.state, calls.collectionWhere], [`https://painel.exemplo/p/igreja-exemplo/enviar/${data.token}`, 'ACTIVE', { id: 'c1', tenantId: 't1' }]);
  assert.deepEqual(calls.audit.map((a) => [a.module, a.entityType, a.action]), [['media', 'MediaUploadLink', 'CREATE']]);
});

test('criar link: coleção de outra igreja responde 404 e validade no passado 400', async () => {
  await assert.rejects(() => make({ collection: null }).svc.create(USER, BODY), NotFoundException);
  const { svc, calls } = make({ collection: { id: 'c1', type: 'MANUAL' } });
  await assert.rejects(() => svc.create(USER, { ...BODY, expiresAt: '2020-01-01T00:00:00Z' }), BadRequestException);
  assert.equal(calls.linkCreate.length, 0);
});

test('padrões ao criar: aceita vídeo, 200 arquivos, avisa quem criou', async () => {
  const { svc, calls } = make({ collection: { id: 'c1', type: 'MANUAL' } });
  await svc.create(USER, BODY);
  const { acceptVideo, maxFilesPerSender, notifyEmails } = calls.linkCreate[0].data;
  assert.deepEqual([acceptVideo, maxFilesPerSender, notifyEmails], [true, 200, ['ana@exemplo.org']]);
});

test('link: contagens, busca sempre com a igreja', async () => {
  const { svc, calls } = make({ link: {} });
  assert.deepEqual((await svc.get(USER, 'l1')).counts, { batches: 2, files: 7, inReview: 3 });
  assert.deepEqual(calls.linkWhere, { id: 'l1', tenantId: 't1' });
  await assert.rejects(() => make({ link: { tenantId: 't2' } }).svc.get(USER, 'l1'), NotFoundException);
});

test('editar, revogar e reativar: a auditoria leva só o que mudou e nunca o token', async () => {
  const { svc, calls } = make({ link: { expiresAt: new Date('2020-01-01T00:00:00Z') } });
  // Link já vencido: o título muda sem exigir validade nova.
  await svc.update(USER, 'l1', { title: 'Novo', expiresAt: '2020-01-01T00:00:00.000Z' });
  assert.deepEqual([calls.audit[0].before, calls.audit[0].after], [{ title: 'Fotos' }, { title: 'Novo' }]);
  await assert.rejects(() => svc.update(USER, 'l1', { expiresAt: '2021-01-01T00:00:00Z' }), BadRequestException);
  assert.equal((await svc.revoke(USER, 'l1')).state, 'REVOKED');
  await svc.revoke(USER, 'l1');
  assert.equal((await svc.reactivate(USER, 'l1')).state, 'EXPIRED');
  await svc.reactivate(USER, 'l1');
  assert.deepEqual(calls.audit.map((a) => a.action), ['UPDATE', 'REVOKE', 'REACTIVATE']);
  assert.equal(JSON.stringify(calls.audit).includes(TOKEN), false);
});

test('apagar: só link sem envio; com lote responde 409 e nada vai à auditoria', async () => {
  const vazio = make({ link: {} });
  assert.deepEqual(await vazio.svc.remove(USER, 'l1'), { deleted: true });
  assert.deepEqual(vazio.calls.deletes[0].where, { id: 'l1', tenantId: 't1', batches: { none: {} } });
  const usado = make({ link: {}, batches: 1 });
  await assert.rejects(() => usado.svc.remove(USER, 'l1'), ConflictException);
  assert.equal(usado.calls.audit.length, 0);
});

test('QR Code: SVG e PNG do endereço do link', async () => {
  const qr = await make({ link: {} }).svc.qr(USER, 'l1');
  assert.match(qr.svg, /^<svg/);
  assert.match(qr.pngDataUrl, /^data:image\/png;base64,/);
});

test('corpo: título obrigatório ao criar e opcional ao editar; "false" em texto é recusado; coleção não se edita', async () => {
  const pipe = new ValidationPipe({
    whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true },
  });
  const run = (metatype: any, body: Row) => pipe.transform(body, { type: 'body', metatype });
  const id = '0b8f6c1e-5d1c-4a77-9d53-0f6a7f1f0a01';
  const ok = await run(CreateUploadLinkDto, { collectionId: id, title: ' Fotos ', consentText: 'Texto', acceptVideo: false });
  assert.deepEqual([ok.title, ok.acceptVideo], ['Fotos', false]);
  await assert.rejects(() => run(CreateUploadLinkDto, { collectionId: id, consentText: 'Texto' }));
  await assert.rejects(() => run(CreateUploadLinkDto, { collectionId: id, title: '  ', consentText: 'Texto' }));
  assert.equal((await run(UpdateUploadLinkDto, { message: '', expiresAt: null })).message, null);
  for (const body of [{ title: null }, { acceptVideo: 'false' }, { maxFilesPerSender: 501 }, { notifyEmails: ['x'] }, { collectionId: id }])
    await assert.rejects(() => run(UpdateUploadLinkDto, body), JSON.stringify(body));
});
