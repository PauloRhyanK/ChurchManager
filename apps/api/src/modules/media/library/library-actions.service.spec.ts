import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AdminUserRole, AdminUserStatus } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { AuthUser } from '../../auth/auth-user';
import { ReviewAssetDto } from './dto/library.dto';
import { LibraryActionsService } from './library-actions.service';
import { LibraryAssetsService } from './library-assets.service';
import { MediaTagsService } from './media-tags.service';

const T = 't1';
const COL = '33333333-3333-4333-8333-333333333333';

function member(permissions: AuthUser['permissions']): AuthUser {
  return {
    userId: 'u1',
    tenantId: T,
    tenantSlug: 'demo',
    email: 'a@b.c',
    role: AdminUserRole.TENANT_MEMBER,
    status: AdminUserStatus.ACTIVE,
    permissions,
  };
}
const team = member({ MEDIA: 'EDIT' });
const coordinator = member({ MEDIA: 'EDIT', MEDIA_ADMIN: 'EDIT' });

type Row = Record<string, any>;
const asset = (id: string, extra: Row = {}): Row => ({
  id,
  tenantId: T,
  inLibrary: true,
  status: 'ACTIVE',
  usage: 'INTERNAL',
  kind: 'PHOTO',
  title: id,
  description: null,
  creditName: null,
  capturedAt: null,
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  collectionId: null,
  archivedAt: null,
  ...extra,
});

/** Prisma falso em memória: guarda `writes` e `audits`; a transação roda direto sobre o mesmo objeto. */
function makeDb(rows: Row[]) {
  const writes: string[] = [];
  const audits: Row[] = [];
  const tagTable: { id: string; slug: string; name: string }[] = [];
  const links: { assetId: string; tagId: string }[] = [];
  const view = (r: Row) => ({
    ...r,
    collection: null,
    tags: links.filter((l) => l.assetId === r.id).map((l) => ({ tag: tagTable.find((t) => t.id === l.tagId)! })),
  });
  const match = (r: Row, w: Row) =>
    r.tenantId === w.tenantId && r.inLibrary === w.inLibrary && (w.id.in ? w.id.in.includes(r.id) : r.id === w.id);
  const db: Row = {
    rows,
    tagTable,
    writes,
    audits,
    row: (id: string) => rows.find((r) => r.id === id)!,
    tagsOf: (id: string) => links.filter((l) => l.assetId === id).map((l) => tagTable.find((t) => t.id === l.tagId)!.slug),
    /** Transação com desfazer de verdade: se o callback lança, tudo volta ao que era. */
    $transaction: async (fn: (t: Row) => unknown) => {
      const snap = structuredClone({ rows, tagTable, links, audits, writes });
      try {
        return await fn(db);
      } catch (e) {
        rows.splice(0, rows.length, ...snap.rows);
        tagTable.splice(0, tagTable.length, ...snap.tagTable);
        links.splice(0, links.length, ...snap.links);
        audits.splice(0, audits.length, ...snap.audits);
        writes.splice(0, writes.length, ...snap.writes);
        throw e;
      }
    },
    /** Depois da próxima leitura em lote, outra pessoa mexe neste arquivo. */
    touchAfterRead: undefined as string | undefined,
    mediaAsset: {
      findFirst: async ({ where }: Row) => {
        const r = rows.find((x) => match(x, where));
        return r ? view(r) : null;
      },
      findMany: async ({ where }: Row) => {
        const out = rows.filter((x) => match(x, where)).map(view);
        const other = rows.find((r) => r.id === db.touchAfterRead);
        if (other) other.updatedAt = new Date('2026-02-02T00:00:00Z');
        return out;
      },
      updateMany: async ({ where, data }: Row) => {
        const r = rows.find((x) => x.id === where.id && x.tenantId === where.tenantId && x.updatedAt.getTime() === where.updatedAt.getTime());
        if (!r) return { count: 0 };
        writes.push('asset');
        Object.assign(r, data);
        return { count: 1 };
      },
    },
    mediaTag: {
      createMany: async ({ data }: Row) => {
        for (const d of data) if (!tagTable.some((t) => t.slug === d.slug)) tagTable.push({ id: `tag-${d.slug}`, slug: d.slug, name: d.name });
        writes.push('tags');
      },
      findMany: async ({ where }: Row) => tagTable.filter((t) => where.slug.in.includes(t.slug)),
    },
    mediaAssetTag: {
      deleteMany: async ({ where }: Row) => {
        writes.push('untag');
        for (let i = links.length - 1; i >= 0; i--) {
          if (links[i].assetId === where.assetId && where.tenantId === T && where.tagId.in.includes(links[i].tagId)) links.splice(i, 1);
        }
      },
      createMany: async ({ data }: Row) => {
        writes.push('tag');
        for (const d of data) if (links.some((l) => l.assetId === d.assetId && l.tagId === d.tagId)) throw new Error('duplicado');
        links.push(...data.map((d: Row) => ({ assetId: d.assetId, tagId: d.tagId })));
      },
    },
    mediaCollection: { findFirst: async ({ where }: Row) => (where.id === COL && where.tenantId === T ? { id: COL } : null) },
    ministry: { findFirst: async () => null },
    event: { findFirst: async () => null },
    worshipService: { findFirst: async () => null },
    adminUser: { findUnique: async () => ({ name: 'Ana', email: 'a@b.c' }) },
  };
  return db;
}

function svc(db: Row) {
  const assets = { toDto: async (row: Row) => row };
  const library = new LibraryAssetsService(db as never, assets as never, {} as never, {} as never);
  const audit = { record: async (input: Row) => void db.audits.push(input) };
  return new LibraryActionsService(db as never, library, assets as never, new MediaTagsService(db as never), audit as never);
}

test('lote: id de outra igreja ou fora do acervo derruba tudo com 404', async () => {
  const db = makeDb([asset('a'), asset('b'), asset('z', { inLibrary: false }), asset('o', { tenantId: 'outra' })]);
  await assert.rejects(svc(db).batch(team, { ids: ['a', 'b', 'z'], action: 'ARCHIVE' }), NotFoundException);
  await assert.rejects(svc(db).batch(team, { ids: ['a', 'o'], action: 'ARCHIVE' }), NotFoundException);
  assert.equal(db.writes.length, 0);
});

test('mover e etiquetar em lote: { updated } e uma auditoria por arquivo', async () => {
  const db = makeDb([asset('a'), asset('b')]);
  assert.deepEqual(await svc(db).batch(team, { ids: ['a', 'b'], action: 'MOVE', collectionId: COL }), { updated: 2 });
  assert.deepEqual(await svc(db).batch(team, { ids: ['a', 'b'], action: 'ADD_TAGS', tagNames: ['Louvor', 'louvor'] }), { updated: 2 });
  assert.deepEqual([db.rows.map((r: Row) => r.collectionId), db.tagsOf('a')], [[COL, COL], ['louvor']]);
  assert.deepEqual(db.audits.map((x: Row) => [x.module, x.entityType, x.action]), Array(4).fill(['media', 'MediaAsset', 'UPDATE']));
});

test('moderação: só IN_REVIEW; recusar exige motivo e grava REJECTED', async () => {
  const db = makeDb([asset('r', { status: 'IN_REVIEW' }), asset('a')]);
  await assert.rejects(svc(db).review(team, 'a', { decision: 'APPROVE' }), ConflictException);
  assert.equal((await validate(plainToInstance(ReviewAssetDto, { decision: 'REJECT' })))[0]?.property, 'reason');
  await svc(db).review(team, 'r', { decision: 'REJECT', reason: 'Fora de foco' });
  assert.deepEqual([db.row('r').status, db.row('r').rejectReason, db.audits.at(-1)?.action], ['REJECTED', 'Fora de foco', 'REJECT']);
});

test('tirar de RESTRICTED sem ser coordenação: 403 no PATCH e no lote, nada muda', async () => {
  const db = makeDb([asset('x', { usage: 'RESTRICTED' })]);
  await assert.rejects(svc(db).update(team, 'x', { usage: 'INTERNAL' }), ForbiddenException);
  await assert.rejects(svc(db).batch(team, { ids: ['x'], action: 'SET_USAGE', usage: 'PUBLISHABLE' }), ForbiddenException);
  assert.equal(db.row('x').usage, 'RESTRICTED');
  await svc(db).update(coordinator, 'x', { usage: 'INTERNAL' });
  assert.equal(db.row('x').usage, 'INTERNAL');
});

test('tipo: vídeo e áudio não entram nem saem por edição; foto vira marca', async () => {
  const db = makeDb([asset('v', { kind: 'VIDEO' }), asset('p')]);
  await assert.rejects(svc(db).update(team, 'v', { kind: 'PHOTO' }), ConflictException);
  await assert.rejects(svc(db).update(team, 'p', { kind: 'AUDIO' }), ConflictException);
  await assert.rejects(svc(db).batch(team, { ids: ['p', 'v'], action: 'SET_KIND', kind: 'BRAND' }), ConflictException);
  assert.equal(db.writes.length, 0);
  await svc(db).update(team, 'p', { kind: 'BRAND' });
  assert.equal(db.row('p').kind, 'BRAND');
});

test('editar: só o que mudou vai para a auditoria; sem mudança, nada é gravado; referência alheia é 400', async () => {
  const db = makeDb([asset('a')]);
  await svc(db).update(team, 'a', { title: 'a', description: null });
  assert.deepEqual([db.writes.length, db.audits.length], [0, 0]);
  await svc(db).update(team, 'a', { title: 'Novo', description: null });
  assert.deepEqual([db.audits[0].before, db.audits[0].after], [{ title: 'a' }, { title: 'Novo' }]);
  await assert.rejects(svc(db).update(team, 'a', { eventId: COL }), BadRequestException);
});

test('arquivar: grava ARCHIVE; repetir não grava nem audita', async () => {
  const db = makeDb([asset('a')]);
  await svc(db).setArchived(team, 'a', true);
  await svc(db).setArchived(team, 'a', true);
  assert.deepEqual(db.audits.map((x: Row) => x.action), ['ARCHIVE']);
  await svc(db).setArchived(team, 'a', false);
  assert.deepEqual([db.audits.at(-1)?.action, db.row('a').archivedAt], ['RESTORE', null]);
});

test('etiquetas: substitui a lista; REMOVE_TAGS tira por slug sem criar etiqueta', async () => {
  const db = makeDb([asset('a')]);
  await svc(db).setTags(team, 'a', ['Louvor', 'Culto']);
  assert.deepEqual(db.tagsOf('a'), ['louvor', 'culto']);
  await svc(db).batch(team, { ids: ['a'], action: 'REMOVE_TAGS', tagNames: ['LOUVOR', 'Inexistente'] });
  assert.deepEqual(db.tagsOf('a'), ['culto']);
  assert.equal(db.tagTable.some((t: Row) => t.slug === 'inexistente'), false);
});

test('lote: campo da ação faltando é 400; mais de 20 etiquetas é 409; nada gravado', async () => {
  const db = makeDb([asset('a')]);
  await assert.rejects(svc(db).batch(team, { ids: ['a'], action: 'MOVE' }), BadRequestException);
  await assert.rejects(svc(db).batch(team, { ids: ['a'], action: 'ADD_TAGS', tagNames: [] }), BadRequestException);
  await assert.rejects(svc(db).batch(team, { ids: ['a'], action: 'REJECT' }), BadRequestException);
  await svc(db).setTags(team, 'a', Array.from({ length: 20 }, (_, i) => `t${i}`));
  const before = db.writes.length;
  await assert.rejects(svc(db).batch(team, { ids: ['a'], action: 'ADD_TAGS', tagNames: ['extra'] }), ConflictException);
  assert.equal(db.writes.length, before);
});

test('concorrência: arquivo alterado depois da leitura é 409 e o lote inteiro volta', async () => {
  const db = makeDb([asset('a'), asset('b')]);
  db.touchAfterRead = 'b';
  await assert.rejects(svc(db).batch(team, { ids: ['a', 'b'], action: 'MOVE', collectionId: COL }), ConflictException);
  assert.deepEqual([db.writes.length, db.audits.length, db.row('a').collectionId], [0, 0, null]);
});

test('moderação: aprovar aplica coleção, uso e etiquetas e registra quem revisou', async () => {
  const db = makeDb([asset('r', { status: 'IN_REVIEW' })]);
  await svc(db).review(team, 'r', { decision: 'APPROVE', collectionId: COL, usage: 'PUBLISHABLE', tagNames: ['Louvor'] });
  const r = db.row('r');
  assert.deepEqual([r.status, r.reviewedById, r.reviewedAt instanceof Date, r.collectionId, r.usage], ['ACTIVE', 'u1', true, COL, 'PUBLISHABLE']);
  assert.deepEqual([db.tagsOf('r'), db.audits.at(-1)?.action, db.audits.at(-1)?.after.tags], [['louvor'], 'APPROVE', ['Louvor']]);
});

test('moderação: aprovar com uso novo num restrito, sem ser coordenação, é 403', async () => {
  const db = makeDb([asset('r', { status: 'IN_REVIEW', usage: 'RESTRICTED' })]);
  await assert.rejects(svc(db).review(team, 'r', { decision: 'APPROVE', usage: 'INTERNAL' }), ForbiddenException);
  assert.deepEqual([db.row('r').status, db.row('r').usage, db.writes.length], ['IN_REVIEW', 'RESTRICTED', 0]);
});

test('lote: aprovar com um arquivo fora de revisão é 409, nada gravado, e etiquetas não entram', async () => {
  const db = makeDb([asset('r', { status: 'IN_REVIEW' }), asset('a')]);
  await assert.rejects(svc(db).batch(team, { ids: ['r', 'a'], action: 'APPROVE' }), ConflictException);
  assert.equal(db.writes.length, 0);
  await svc(db).batch(team, { ids: ['r'], action: 'APPROVE', tagNames: ['ignorada'] });
  assert.deepEqual([db.row('r').status, db.tagsOf('r')], ['ACTIVE', []]);
});

test('capturedAt só com o dia vale aquele dia em Brasília; crédito em branco vira null', async () => {
  const db = makeDb([asset('a', { creditName: 'Ana' })]);
  await svc(db).update(team, 'a', { capturedAt: '2026-03-05', creditName: '   ' });
  assert.deepEqual([db.row('a').capturedAt.toISOString(), db.row('a').creditName], ['2026-03-05T03:00:00.000Z', null]);
  await svc(db).update(team, 'a', { capturedAt: '2026-03-05T10:00:00.000Z' });
  assert.equal(db.row('a').capturedAt.toISOString(), '2026-03-05T10:00:00.000Z');
});

test('etiquetas: auditoria leva o nome gravado e a lista muda por diferença (sem apagar as de fora)', async () => {
  const db = makeDb([asset('a')]);
  await svc(db).setTags(team, 'a', ['Louvor']);
  await svc(db).setTags(team, 'a', ['LOUVOR', 'Culto']);
  assert.deepEqual([db.tagsOf('a'), db.audits.at(-1)?.after.tags, db.writes.filter((w: string) => w === 'untag').length], [['louvor', 'culto'], ['Louvor', 'Culto'], 0]);
});
