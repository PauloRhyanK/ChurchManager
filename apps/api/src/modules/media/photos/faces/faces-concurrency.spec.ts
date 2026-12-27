/**
 * As trancas do reconhecimento contra um Postgres de verdade: o mundo em memória roda uma transação
 * por vez e não provaria nada aqui. Só com `TEST_DATABASE_URL`. Nenhuma foto: imagens de roteiro.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../../../prisma/prisma.service';
import { type Church, type Ctx, dbTest, newChurch, newMember, services } from '../../../../testing/gestao-db';
import { movePhotoLinks } from '../../../members/duplicates/members-merge-links';
import { MediaJobsService } from '../../worker/media-jobs.service';
import { AlbumRecognitionService } from './album-recognition.service';
import { FaceEngineGate } from './engine/face-engine.provider';
import { FakeFaceEngine, fakeImage } from './engine/fake-face-engine';
import { FacePurgeService } from './face-purge.service';
import { PersonMatchesService } from './person-matches.service';

const PHOTOS = 8;
const BORN = new Date('1990-01-01');

/** Segura as buscas até `parties` terem chegado: as transações começam juntas. */
class MeetingEngine extends FakeFaceEngine {
  parties = 1;
  private waiting: (() => void)[] = [];
  override async searchByImage(id: string, image: Buffer, min: number) {
    const hits = await super.searchByImage(id, image, min);
    await new Promise<void>((go) => {
      this.waiting.push(go);
      if (this.waiting.length >= this.parties) this.waiting.splice(0).forEach((f) => f());
    });
    return hits;
  }
}

/** Álbum pronto com `PHOTOS` fotos do mesmo rosto, e duas pessoas cadastradas que se parecem com ele. */
async function scene(c: Ctx, ch: Church) {
  const prisma = c.prisma as PrismaService;
  const tenantId = ch.tenantId;
  const objects = new Map<string, Buffer>();
  const storage = {
    getPrivateObject: async (key: string) => objects.get(key) ?? null,
    deletePrivateObject: async (key: string) => void objects.delete(key),
  };
  const audit = { record: async () => undefined };
  const engine = new MeetingEngine();
  const gate = new FaceEngineGate(engine, { engine: 'fake', region: 'x', prefix: 'cm-fake' } as never);
  const jobs = new MediaJobsService(prisma);
  const purge = new FacePurgeService(prisma, storage as never, gate, jobs, audit as never, {} as never, { pruneEmptyForMember: async () => ({ removed: 0 }) } as never);
  const recognition = new AlbumRecognitionService(prisma, gate, jobs, storage as never, {} as never, {} as never, purge, audit as never);
  const matches = new PersonMatchesService(prisma, storage as never, audit as never);

  const album = await prisma.mediaAlbum.create({ data: { tenantId, title: 'Álbum exemplo', date: new Date('2026-12-06'), status: 'READY' } });
  const collectionId = `cm-fake-${album.id}`;
  await engine.createCollection(collectionId);
  await prisma.mediaAlbumRecognition.create({
    data: { tenantId, albumId: album.id, engine: 'fake', collectionId, status: 'DONE', startedAt: new Date(), indexExpiresAt: new Date(Date.now() + 86_400_000) },
  });
  for (let i = 0; i < PHOTOS; i += 1) {
    const asset = await prisma.mediaAsset.create({
      data: { tenantId, title: 'foto', kind: 'PHOTO', source: 'ALBUM', originalName: 'foto.jpg', contentType: 'image/jpeg', sizeBytes: 1, storageKey: `x/${randomUUID()}`, status: 'ACTIVE' },
    });
    const photo = await prisma.mediaAlbumPhoto.create({ data: { tenantId, albumId: album.id, assetId: asset.id, facesIndexedAt: new Date() } });
    const [face] = await engine.indexImage(collectionId, fakeImage([{ person: `r${i}`, similarTo: { ana: 99, bia: 99 } }]), photo.id, 20);
    await prisma.mediaFace.create({
      data: { tenantId, albumId: album.id, albumPhotoId: photo.id, engineFaceId: face.faceId, boxLeft: 0, boxTop: 0, boxWidth: 0.1, boxHeight: 0.1, confidence: 99 },
    });
  }
  const person = async (name: string) => {
    const { id: memberId } = await newMember(c, tenantId, { birthDate: BORN });
    const consent = await prisma.memberConsent.create({
      data: { tenantId, memberId, purpose: 'PHOTO_SEARCH', termVersion: '1', termText: 'x', method: 'IN_PERSON', grantedAt: new Date() },
    });
    const photoKey = `face-ref/${randomUUID()}`;
    objects.set(photoKey, fakeImage([{ person: name }]));
    await prisma.mediaFaceEnrollment.create({ data: { tenantId, memberId, consentId: consent.id, source: 'PANEL', status: 'ACTIVE', photoKey } });
    return memberId;
  };
  const search = (memberId: string) => recognition.matchMember(tenantId, album.id, memberId, { counted: false, last: false });
  return { prisma, tenantId, albumId: album.id, engine, purge, matches, ana: await person('ana'), bia: await person('bia'), search };
}

dbTest('duas buscas ao mesmo tempo no mesmo rosto: nenhuma ligação passa direto', async () => {
  const c = services();
  const s = await scene(c, await newChurch(c));
  s.engine.parties = 2;
  await Promise.all([s.search(s.ana), s.search(s.bia)]);
  const rows = await s.prisma.mediaPersonMatch.findMany({ where: { albumId: s.albumId } });
  assert.deepEqual([rows.length, rows.filter((r) => r.status === 'CONFIRMED').length], [PHOTOS * 2, 0]);
});

dbTest('duas pessoas confirmando o mesmo rosto ao mesmo tempo: só uma vale', async () => {
  const c = services();
  const ch = await newChurch(c);
  const s = await scene(c, ch);
  await s.search(s.ana);
  await s.search(s.bia);
  const rows = await s.prisma.mediaPersonMatch.findMany({ where: { albumId: s.albumId } });
  const idsOf = (memberId: string) => rows.filter((r) => r.memberId === memberId).map((r) => r.id);
  const decide = (memberId: string) => s.matches.decide(s.tenantId, { id: ch.userId } as never, s.albumId, { ids: idsOf(memberId), decision: 'CONFIRM' });
  const results = await Promise.allSettled([decide(s.ana), decide(s.bia)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  const after = await s.prisma.mediaPersonMatch.groupBy({ by: ['status'], where: { albumId: s.albumId }, _count: { _all: true } });
  assert.deepEqual(Object.fromEntries(after.map((g) => [g.status, g._count._all])), { CONFIRMED: PHOTOS, REJECTED: PHOTOS });
});

/** `work` começa quando o motor já respondeu à busca e ela vai gravar. */
async function searchDuring(s: Awaited<ReturnType<typeof scene>>, work: () => Promise<unknown>): Promise<void> {
  s.engine.parties = 2;
  const search = s.search(s.ana);
  await s.engine.searchByImage(`cm-fake-${s.albumId}`, fakeImage([{ person: 'x' }]), 99);
  await Promise.all([search, work()]);
}

dbTest('revogar durante a busca: nenhuma ligação sobra, em qualquer ordem', async () => {
  const c = services();
  const ch = await newChurch(c);
  for (let i = 0; i < 4; i += 1) {
    const s = await scene(c, ch);
    await searchDuring(s, () => s.purge.purgeMember(s.tenantId, s.ana, null));
    assert.equal(await s.prisma.mediaPersonMatch.count({ where: { memberId: s.ana } }), 0);
  }
});

dbTest('mesclar fichas durante a busca: nenhuma ligação fica na ficha que saiu', async () => {
  const c = services();
  const ch = await newChurch(c);
  const s = await scene(c, ch);
  const { id: stay } = await newMember(c, ch.tenantId);
  // A mesclagem lê as ligações, para no meio, e a busca tenta gravar as dela.
  let search: Promise<unknown> = Promise.resolve();
  await s.prisma.$transaction(async (tx) => {
    const paused = new Proxy(tx, {
      get(target, key) {
        if (key !== 'mediaFaceEnrollment') return Reflect.get(target, key);
        const real = target.mediaFaceEnrollment;
        return {
          ...real,
          count: async (args: never) => {
            search = s.search(s.ana);
            await Promise.race([search, new Promise((r) => setTimeout(r, 1500))]);
            return real.count(args);
          },
          updateMany: (args: never) => real.updateMany(args),
          findMany: (args: never) => real.findMany(args),
          deleteMany: (args: never) => real.deleteMany(args),
        };
      },
    });
    await movePhotoLinks(paused, s.tenantId, s.ana, stay);
  }, { maxWait: 10_000, timeout: 20_000 });
  await search;
  assert.equal(await s.prisma.mediaPersonMatch.count({ where: { memberId: s.ana } }), 0);
});
