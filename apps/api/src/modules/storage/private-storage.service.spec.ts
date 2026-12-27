import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { InternalServerErrorException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { PrivateStorageService } from './private-storage.service';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const KEY = `tenants/${TENANT}/media/original/11111111-1111-4111-8111-111111111111.jpg`;
const UP = { tenantId: TENANT, folder: 'media/original', ext: 'jpg', contentType: 'image/jpeg' };

const ENV: Record<string, string> = {
  R2_ENDPOINT: 'https://conta.r2.cloudflarestorage.com',
  R2_ACCESS_KEY_ID: 'k',
  R2_SECRET_ACCESS_KEY: 's',
  R2_BUCKET_NAME: 'pub',
  R2_PRIVATE_BUCKET_NAME: 'priv',
};
const saved: Record<string, string | undefined> = {};

before(() => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
});
after(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

type Cmd = { constructor: { name: string }; input: Record<string, unknown> };

function real() {
  return new PrivateStorageService();
}

function fake(send: (cmd: Cmd) => Promise<unknown>) {
  const sent: Cmd[] = [];
  const service = new PrivateStorageService();
  (service as unknown as { s3Client: unknown }).s3Client = {
    send: async (cmd: Cmd) => {
      sent.push(cmd);
      return send(cmd);
    },
  };
  return { service, sent };
}

test('getStableSignedUrl: a mesma URL dentro da hora, outra na hora seguinte', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-22T14:20:00Z') });
  const a = await real().getStableSignedUrl(KEY);
  t.mock.timers.setTime(Date.parse('2026-12-22T14:59:59Z'));
  assert.equal(await real().getStableSignedUrl(KEY), a);
  t.mock.timers.setTime(Date.parse('2026-12-22T15:00:01Z'));
  assert.notEqual(await real().getStableSignedUrl(KEY), a);
  assert.equal(new URL(a).searchParams.get('X-Amz-Date'), '20261222T140000Z');
  assert.equal(new URL(a).searchParams.get('X-Amz-Expires'), '7200');
});

test('sem R2_PRIVATE_BUCKET_NAME, todo método novo responde 503', async () => {
  const prev = process.env.R2_PRIVATE_BUCKET_NAME;
  delete process.env.R2_PRIVATE_BUCKET_NAME;
  try {
    const s = new PrivateStorageService();
    for (const call of [() => s.createUploadUrl(UP), () => s.createMultipartUpload(UP), () => s.signUploadPart(KEY, 'u', 1), () => s.listUploadedParts(KEY, 'u'),
      () => s.completeMultipartUpload(KEY, 'u', []), () => s.abortMultipartUpload(KEY, 'u'), () => s.headPrivateObject(KEY), () => s.getPrivateObject(KEY),
      () => s.getStableSignedUrl(KEY), () => s.getDownloadUrl(KEY, 'a.jpg')]) await assert.rejects(call, ServiceUnavailableException);
  } finally {
    process.env.R2_PRIVATE_BUCKET_NAME = prev;
  }
});

test('createUploadUrl: chave do tenant e URL de PUT válida por 1 hora', async () => {
  const { key, url } = await real().createUploadUrl(UP);
  assert.match(key, new RegExp(`^tenants/${TENANT}/media/original/[0-9a-f-]{36}\\.jpg$`));
  const u = new URL(url);
  assert.equal(u.searchParams.get('X-Amz-Expires'), '3600');
  assert.ok(u.pathname.endsWith(key));
});

test('createUploadUrl: com contentLength o tamanho entra na assinatura; sem ele, não', async () => {
  const signed = async (input: typeof UP & { contentLength?: number }) =>
    (new URL((await real().createUploadUrl(input)).url).searchParams.get('X-Amz-SignedHeaders') ?? '').split(';');
  assert.ok((await signed({ ...UP, contentLength: 1024 })).includes('content-length'));
  assert.ok(!(await signed(UP)).includes('content-length'));
});

test('headPrivateObject: tamanho, tipo e etag sem aspas; null quando o R2 responde 404', async () => {
  const ok = fake(async () => ({ ContentLength: 8421337, ContentType: 'image/jpeg', ETag: '"abc"' }));
  assert.deepEqual(await ok.service.headPrivateObject(KEY), { sizeBytes: 8421337, contentType: 'image/jpeg', etag: 'abc' });
  const missing = fake(async () => {
    throw Object.assign(new Error('NotFound'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });
  });
  assert.equal(await missing.service.headPrivateObject(KEY), null);
});

test('getPrivateObject: manda Range e devolve os bytes; null quando não existe', async () => {
  const body = { transformToByteArray: async () => new Uint8Array([1, 2, 3]) };
  const ok = fake(async () => ({ Body: body }));
  const buf = await ok.service.getPrivateObject(KEY, { start: 0, end: 4095 });
  assert.deepEqual([...(buf as Buffer)], [1, 2, 3]);
  assert.equal(ok.sent[0].input.Range, 'bytes=0-4095');
  const missing = fake(async () => {
    throw Object.assign(new Error('x'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
  });
  assert.equal(await missing.service.getPrivateObject(KEY), null);
});

test('listUploadedParts: junta as páginas, em ordem, sem aspas no etag', async () => {
  const { service, sent } = fake(async (cmd) =>
    cmd.input.PartNumberMarker === undefined
      ? { Parts: [{ PartNumber: 1, ETag: '"a"', Size: 10 }, { PartNumber: 2, ETag: '"b"', Size: 10 }], IsTruncated: true, NextPartNumberMarker: '2' }
      : { Parts: [{ PartNumber: 3, ETag: '"c"', Size: 4 }], IsTruncated: false },
  );
  assert.deepEqual(await service.listUploadedParts(KEY, 'u'), [
    { number: 1, etag: 'a', sizeBytes: 10 },
    { number: 2, etag: 'b', sizeBytes: 10 },
    { number: 3, etag: 'c', sizeBytes: 4 },
  ]);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].input.PartNumberMarker, '2');
});

test('getDownloadUrl: 5 minutos e Content-Disposition seguro', async () => {
  const url = new URL(await real().getDownloadUrl(KEY, 'Ação "final"\r\n.jpg'));
  assert.equal(url.searchParams.get('X-Amz-Expires'), '300');
  const cd = url.searchParams.get('response-content-disposition') as string;
  assert.ok(cd.startsWith('attachment; filename="'));
  assert.ok(cd.includes("filename*=UTF-8''A%C3%A7%C3%A3o"));
  assert.ok(!/[\r\n]/.test(cd));
  assert.ok(!cd.slice('attachment; filename="'.length).split('"')[0].includes('\\'));
});

test('getDownloadUrl e getSignedUrl: response-content-type só quando o tipo é informado', async () => {
  const s = real();
  const ct = (u: string) => new URL(u).searchParams.get('response-content-type');
  assert.equal(ct(await s.getDownloadUrl(KEY, 'a.jpg', 'image/jpeg')), 'image/jpeg');
  assert.equal(ct(await s.getDownloadUrl(KEY, 'a.jpg')), null);
  assert.equal(ct(await s.getSignedUrl(KEY, 3600, 'video/mp4')), 'video/mp4');
  assert.equal(ct(await s.getSignedUrl(KEY)), null);
});

test('multipart: cria, assina parte, conclui e aborta com os comandos certos', async () => {
  const { service, sent } = fake(async (cmd) =>
    cmd.constructor.name === 'CreateMultipartUploadCommand' ? { UploadId: 'up1' } : {},
  );
  const { key, uploadId } = await service.createMultipartUpload(UP);
  assert.equal(uploadId, 'up1');
  assert.match(key, /^tenants\//);
  const url = new URL(await real().signUploadPart(KEY, 'up1', 3));
  assert.equal(url.searchParams.get('partNumber'), '3');
  assert.equal(url.searchParams.get('uploadId'), 'up1');
  assert.equal(url.searchParams.get('X-Amz-Expires'), '3600');
  await service.completeMultipartUpload(KEY, 'up1', [{ number: 1, etag: 'a' }]);
  await service.abortMultipartUpload(KEY, 'up1');
  assert.deepEqual(sent.map((c) => c.constructor.name), ['CreateMultipartUploadCommand', 'CompleteMultipartUploadCommand', 'AbortMultipartUploadCommand']);
  assert.deepEqual((sent[1].input.MultipartUpload as { Parts: unknown[] }).Parts, [{ PartNumber: 1, ETag: '"a"' }]);
});

test('abortMultipartUpload: envio que já não existe (NoSuchUpload) não é erro; outro erro continua 500', async () => {
  Logger.overrideLogger(false);
  try {
    const gone = fake(async () => {
      throw Object.assign(new Error('NoSuchUpload'), { name: 'NoSuchUpload', $metadata: { httpStatusCode: 404 } });
    });
    await gone.service.abortMultipartUpload(KEY, 'up1');
    const goneNoStatus = fake(async () => {
      throw Object.assign(new Error('NoSuchUpload'), { name: 'NoSuchUpload' });
    });
    await goneNoStatus.service.abortMultipartUpload(KEY, 'up1');
    const broken = fake(async () => {
      throw Object.assign(new Error('falha'), { name: 'InternalError', $metadata: { httpStatusCode: 500 } });
    });
    await assert.rejects(broken.service.abortMultipartUpload(KEY, 'up1'), InternalServerErrorException);
  } finally {
    Logger.overrideLogger(['log', 'error', 'warn', 'debug', 'verbose', 'fatal']);
  }
});

test('copyPrivateObject: copia só se o etag conferido ainda vale; objeto trocado ou ausente devolve null', async () => {
  const input = { fromKey: KEY, etag: 'abc', tenantId: TENANT, folder: 'media/original', ext: 'jpg' };
  const ok = fake(async () => ({}));
  const copied = await ok.service.copyPrivateObject(input);
  assert.match(copied?.key ?? '', new RegExp(`^tenants/${TENANT}/media/original/[0-9a-f-]{36}\\.jpg$`));
  const { Bucket, Key, CopySource, CopySourceIfMatch } = ok.sent[0].input;
  assert.deepEqual([Bucket, Key, CopySource, CopySourceIfMatch], ['priv', copied?.key, `priv/${KEY}`, '"abc"']);
  for (const status of [404, 412]) {
    const gone = fake(async () => {
      throw Object.assign(new Error('x'), { name: 'Falha', $metadata: { httpStatusCode: status } });
    });
    assert.equal(await gone.service.copyPrivateObject(input), null);
  }
  Logger.overrideLogger(false);
  const down = fake(async () => {
    throw new Error('rede');
  });
  await assert.rejects(down.service.copyPrivateObject(input), InternalServerErrorException);
});
