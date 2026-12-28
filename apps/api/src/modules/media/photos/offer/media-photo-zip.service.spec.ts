import assert from 'node:assert/strict';
import { afterEach, beforeEach } from 'node:test';
import type { MediaJob } from '@prisma/client';
import { dbTest, hoursAgo, offerChurch, offerWorld } from './testing';
import { ZIP_PART_BYTES } from './media-photo-zip.service';

const realFetch = globalThis.fetch;
let world: ReturnType<typeof offerWorld>;
beforeEach(() => {
  globalThis.fetch = (async (url: string, init: { body: Buffer; method: string }) => {
    assert.equal(init.method, 'PUT');
    return new Response(null, { status: 200, headers: { etag: world.storage.putPart(url, init.body) } });
  }) as never;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Nomes das entradas, lidos do diretório central do ZIP. */
function entries(zip: Buffer): string[] {
  const names: string[] = [];
  for (let at = zip.indexOf('PK\x01\x02', 0, 'latin1'); at >= 0; at = zip.indexOf('PK\x01\x02', at + 46, 'latin1')) {
    names.push(zip.subarray(at + 46, at + 46 + zip.readUInt16LE(at + 28)).toString('utf8'));
  }
  return names;
}

async function released(names: string[]) {
  world = offerWorld();
  const w = world;
  const ch = await offerChurch(w);
  const album = await ch.album();
  const ana = await ch.person();
  const ids: string[] = [];
  for (const [i, originalName] of names.entries()) {
    const id = await ch.photo(album.id, {}, { originalName, capturedAt: new Date(2026, 11, 14, 19, i) });
    await ch.link(album.id, id, ana);
    ids.push(id);
  }
  await w.packages.syncAlbum(ch.tenantId, album.id);
  const { id } = await w.prisma.mediaPhotoPackage.findFirstOrThrow({ where: { albumId: album.id } });
  await w.prisma.$transaction((tx) => w.packages.release(tx, id, { reason: 'COURTESY' }));
  const job = { tenantId: ch.tenantId, payload: { packageId: id } } as unknown as MediaJob;
  const pkg = () => w.prisma.mediaPhotoPackage.findUniqueOrThrow({ where: { id } });
  return { w, ch, album, ana, ids, id, job, pkg };
}

dbTest('partes iguais de 16 MiB menos a última, um original por vez, na ordem do álbum e sem nome repetido', async () => {
  const s = await released(['IMG_1.jpg', 'IMG_1.jpg', '../a/b.jpg', 'IMG_1-2.jpg', 'c.jpg']);
  let open = 0;
  let maxOpen = 0;
  const size = 9 * 1024 * 1024;
  s.w.storage.read = async () => {
    open += 1;
    maxOpen = Math.max(maxOpen, open);
    await new Promise((r) => setTimeout(r, 5));
    open -= 1;
    return Buffer.alloc(size, 7);
  };
  await s.w.zip.build(s.job);
  const { zipKey, zipBuiltAt } = await s.pkg();
  assert.match(zipKey!, new RegExp(`^tenants/${s.ch.tenantId}/media/zip/[0-9a-f-]+\\.zip$`));
  assert.ok(zipBuiltAt);
  const parts = s.w.storage.parts.get(zipKey!)!;
  assert.ok(parts.length >= 3);
  assert.ok(parts.slice(0, -1).every((p) => p.length === ZIP_PART_BYTES));
  assert.equal(maxOpen, 1);
  const zip = s.w.storage.objects.get(zipKey!)!;
  assert.ok(zip.length > 5 * size && zip.length < 5 * size + 10_000, 'sem compressão');
  assert.deepEqual(entries(zip), ['IMG_1.jpg', 'IMG_1-2.jpg', '..-a-b.jpg', 'IMG_1-2-2.jpg', 'c.jpg']);
  // A rede de segurança contra queda no meio não sobra na fila.
  assert.equal((await s.ch.jobs('DROP_PHOTO_ZIP')).length, 0);
});

dbTest('falha no meio: o envio é cancelado, o pacote fica sem arquivo e a tentativa seguinte funciona', async () => {
  const s = await released(['a.jpg', 'b.jpg', 'c.jpg']);
  let n = 0;
  s.w.storage.read = async () => {
    n += 1;
    if (n === 2) throw new Error('storage fora do ar');
    return Buffer.alloc(1024);
  };
  await assert.rejects(() => s.w.zip.build(s.job), /fora do ar/);
  assert.equal(s.w.storage.aborted.length, 1);
  assert.equal((await s.pkg()).zipKey, null);
  await s.w.zip.build(s.job);
  assert.ok((await s.pkg()).zipKey);
});

dbTest('queda depois de o arquivo existir e antes de o pacote saber dele: a limpeza já estava na fila e apaga', async () => {
  const s = await released(['a.jpg']);
  s.w.storage.read = async () => Buffer.alloc(16);
  const complete = s.w.storage.completeMultipartUpload.bind(s.w.storage);
  s.w.storage.completeMultipartUpload = async (...args) => {
    await complete(...args);
    // O processo morre aqui: nada mais do `build` acontece.
    await new Promise(() => undefined);
  };
  void s.w.zip.build(s.job);
  while (s.w.storage.completed.length === 0) await new Promise((r) => setTimeout(r, 10));
  const [key] = s.w.storage.completed;
  const [drop] = await s.ch.jobs('DROP_PHOTO_ZIP');
  assert.deepEqual(drop.payload, { key });
  assert.ok(drop.runAfter.getTime() > Date.now() + 20 * 60_000, 'só depois do limite do job');
  await s.w.packages.dropZip(s.ch.tenantId, key);
  assert.equal(s.w.storage.objects.has(key), false);
});

dbTest('foto que saiu do pacote durante a montagem não vai no arquivo: o que ficou velho é descartado e outro é pedido', async () => {
  const s = await released(['a.jpg', 'b.jpg']);
  let first = true;
  s.w.storage.read = async () => {
    if (first) {
      first = false;
      await s.w.prisma.mediaPhotoPackageItem.deleteMany({ where: { packageId: s.id, albumPhotoId: s.ids[1] } });
    }
    return Buffer.alloc(16);
  };
  await s.w.zip.build(s.job);
  assert.equal((await s.pkg()).zipKey, null);
  assert.equal((await s.ch.jobs('BUILD_PACKAGE_ZIP')).length, 1);
  const [stale] = s.w.storage.completed;
  await s.w.packages.dropZip(s.ch.tenantId, stale);
  await s.w.zip.build(s.job);
  assert.deepEqual(entries(s.w.storage.objects.get((await s.pkg()).zipKey!)!), ['a.jpg']);
});

dbTest('pacote que não está liberado ou ficou sem fotos termina sem fazer nada', async () => {
  const s = await released(['a.jpg']);
  await s.w.prisma.mediaPhotoPackageItem.deleteMany({ where: { packageId: s.id } });
  await s.w.zip.build(s.job);
  await s.w.prisma.mediaPhotoPackage.update({ where: { id: s.id }, data: { status: 'EXPIRED' } });
  await s.w.zip.build(s.job);
  assert.equal(s.w.storage.parts.size, 0);
});

dbTest('limpeza: arquivo com mais de 7 dias sai do pacote e vai para a fila de apagar; o recente fica', async () => {
  const s = await released(['a.jpg']);
  const key = `tenants/${s.ch.tenantId}/media/zip/a.zip`;
  const set = (zipBuiltAt: Date) => s.w.prisma.mediaPhotoPackage.update({ where: { id: s.id }, data: { zipKey: key, zipBuiltAt } });
  await set(hoursAgo(24 * 6));
  await s.w.zip.cleanup();
  assert.equal((await s.pkg()).zipKey, key);
  assert.equal(await s.w.zip.state(await s.pkg()), 'READY');
  await set(hoursAgo(24 * 8));
  assert.equal(await s.w.zip.state(await s.pkg()), 'NONE');
  await s.w.zip.cleanup();
  assert.equal((await s.pkg()).zipKey, null);
  assert.deepEqual((await s.ch.jobs('DROP_PHOTO_ZIP')).map((j) => j.payload), [{ key }]);
});
