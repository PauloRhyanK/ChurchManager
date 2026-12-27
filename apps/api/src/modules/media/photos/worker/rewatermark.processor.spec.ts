import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { build, job, photo } from '../testing';
import { RewatermarkProcessor } from './rewatermark.processor';

async function setup() {
  const w = build({ album: {}, photos: [photo('p1')], settings: { watermarkText: 'Nova marca' } });
  const web = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#888' } }).jpeg().toBuffer();
  w.storage.getPrivateObject = async (key: string) => (w.storage.read.push(key), w.log.push('get'), web);
  const seen: { text: string }[] = [];
  const settings = {
    watermarkOptions: async (tenantId: string) => {
      const o = await w.settings.watermarkOptions(tenantId);
      seen.push(o);
      return o;
    },
  };
  return { ...w, seen, proc: new RewatermarkProcessor(w.prisma as never, w.storage as never, settings as never) };
}

test('refazer: lê a versão web, grava a prévia com a configuração de agora, aponta o arquivo para ela e só então apaga a antiga', async () => {
  const { proc, storage, db, seen, log } = await setup();
  await proc.handle(job({ assetId: 'a-p1' }));
  assert.equal(storage.read[0], 'web/p1');
  assert.equal(seen[0].text, 'Nova marca');
  assert.notEqual(db.asset('p1').watermarkKey, 'wm/p1');
  assert.deepEqual(log, ['get', 'put', 'db.update', 'delete:wm/p1']);
});

test('foto apagada enquanto a prévia era refeita: a prévia nova não fica solta no bucket', async () => {
  const { proc, storage, db } = await setup();
  const put = storage.putPrivateObject;
  let created = '';
  storage.putPrivateObject = async () => {
    db.rows.mediaAsset = [];
    const out = await put();
    created = out.key;
    return out;
  };
  await proc.handle(job({ assetId: 'a-p1' }));
  assert.deepEqual(storage.deleted, [created]);
});
