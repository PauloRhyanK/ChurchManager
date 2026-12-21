import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import {
  MediaImageTooLargeError,
  makeThumb,
  makeWeb,
  parseExifDate,
  readImageInfo,
  renderWatermark,
} from './image-variants';

/** Foto gerada em memória; `exif` grava câmera, data e posição; `orientation` grava a rotação do celular. */
async function photo(o: { width: number; height: number; exif?: boolean; orientation?: number }): Promise<Buffer> {
  let img = sharp({ create: { width: o.width, height: o.height, channels: 3, background: { r: 90, g: 140, b: 200 } } }).jpeg();
  if (o.exif) {
    img = img.withExif({
      IFD0: { Model: 'Camera de Teste' },
      IFD2: { DateTimeOriginal: '2026:11:14 19:42:00' },
      IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '23/1 30/1 0/1', GPSLongitudeRef: 'W', GPSLongitude: '46/1 37/1 0/1' },
    });
  }
  if (o.orientation) img = img.withMetadata({ orientation: o.orientation });
  return img.toBuffer();
}

test('miniatura cabe em 480 em WebP, web cabe em 1600 em JPEG, as duas sem dados do arquivo', async () => {
  const original = await photo({ width: 3000, height: 2000, exif: true });
  assert.ok((await sharp(original).metadata()).exif);
  const [thumb, web] = [await sharp(await makeThumb(original)).metadata(), await sharp(await makeWeb(original)).metadata()];
  assert.deepEqual([thumb.format, thumb.width, thumb.height, thumb.exif], ['webp', 480, 320, undefined]);
  assert.deepEqual([web.format, web.width, web.height, web.exif], ['jpeg', 1600, 1067, undefined]);
});

test('foto em pé (orientação 6) sai em pé', async () => {
  const original = await photo({ width: 400, height: 200, orientation: 6 });
  const [info, thumb] = [await readImageInfo(original), await sharp(await makeThumb(original)).metadata()];
  assert.deepEqual([info.width, info.height, thumb.height! > thumb.width!], [200, 400, true]);
});

test('data da foto é lida como horário de Brasília; acima do teto de pixels, erro próprio', async () => {
  assert.equal(parseExifDate('2026:11:14 19:42:00')?.toISOString(), '2026-11-14T22:42:00.000Z');
  assert.deepEqual([parseExifDate('0000:00:00 00:00:00'), parseExifDate(undefined)], [null, null]);
  await assert.rejects(readImageInfo(await photo({ width: 20, height: 20 }), 100), MediaImageTooLargeError);
});

test('readImageInfo lê a data e o modelo da câmera do EXIF', async () => {
  const info = await readImageInfo(await photo({ width: 300, height: 200, exif: true }));
  assert.deepEqual(
    [info.width, info.height, info.capturedAt?.toISOString(), info.cameraModel],
    [300, 200, '2026-11-14T22:42:00.000Z', 'Camera de Teste'],
  );
  const plain = await readImageInfo(await photo({ width: 30, height: 20 }));
  assert.deepEqual([plain.capturedAt, plain.cameraModel], [null, null]);
});

test('marca d\'água: cabe em 1280, desenha a marca e aceita & e < no texto', async () => {
  const web = await makeWeb(await photo({ width: 3000, height: 2000 }));
  const [marked, clean] = [await renderWatermark(web, { text: 'Paz & Vida <Sede>', opacity: 30 }), await renderWatermark(web, { text: 'Paz & Vida <Sede>', opacity: 0 })];
  const meta = await sharp(marked).metadata();
  assert.deepEqual([meta.format, meta.width], ['jpeg', 1280]);
  assert.notDeepEqual(await sharp(marked).raw().toBuffer(), await sharp(clean).raw().toBuffer());
});

test('marca d\'água com logo: o logo entra no lugar do texto', async () => {
  const web = await makeWeb(await photo({ width: 1200, height: 800 }));
  const logo = await sharp({ create: { width: 200, height: 100, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer();
  const [withLogo, clean] = [await renderWatermark(web, { text: '', opacity: 50, logo }), await renderWatermark(web, { text: '', opacity: 0, logo })];
  const meta = await sharp(withLogo).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ['jpeg', 1200, 800]);
  assert.notDeepEqual(await sharp(withLogo).raw().toBuffer(), await sharp(clean).raw().toBuffer());
});

test('JPEG com aviso do decodificador (bytes sobrando antes de um marcador) é processado; cortado no meio continua falhando', async () => {
  const jpeg = await photo({ width: 640, height: 480 });
  // Zeros antes do início dos dados (FF DA): o libjpeg avisa "extraneous bytes before marker 0xda" e abre a foto.
  const sos = jpeg.indexOf(Buffer.from([0xff, 0xda]));
  const noisy = Buffer.concat([jpeg.subarray(0, sos), Buffer.alloc(4), jpeg.subarray(sos)]);
  await assert.rejects(sharp(noisy).toBuffer(), /extraneous bytes before marker 0xda/);
  assert.deepEqual(
    [(await readImageInfo(noisy)).width, (await sharp(await makeThumb(noisy)).metadata()).width],
    [640, 480],
  );
  assert.equal((await sharp(await makeWeb(noisy)).metadata()).width, 640);
  const cut = jpeg.subarray(0, Math.floor(jpeg.length / 2));
  await assert.rejects(makeThumb(cut));
});
