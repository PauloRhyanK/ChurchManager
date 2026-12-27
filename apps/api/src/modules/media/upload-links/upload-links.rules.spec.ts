import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ForbiddenException, UnprocessableEntityException } from '@nestjs/common';
import { CryptoService } from '../../../common/crypto.service';
import { BatchTokenService } from './batch-token.service';
import { assertLinkAcceptsFile, uploadLinkState } from './upload-links.rules';

test('arquivo aceito: imagem até 64 MB; vídeo MP4 ou MOV até 2 GB, só se o link aceita', () => {
  assert.doesNotThrow(() => assertLinkAcceptsFile({ acceptVideo: false }, { contentType: 'image/webp', sizeBytes: 67_108_864 }));
  assert.doesNotThrow(() => assertLinkAcceptsFile({ acceptVideo: true }, { contentType: 'video/quicktime', sizeBytes: 2_147_483_648 }));
  const recusados = [[false, 'image/jpeg', 67_108_865], [false, 'application/pdf', 10], [false, 'application/x-msdownload', 10], [false, 'image/svg+xml', 10], [false, 'video/mp4', 10], [true, 'video/webm', 10], [true, 'video/mp4', 2_147_483_649]] as const;
  for (const [acceptVideo, contentType, sizeBytes] of recusados) assert.throws(() => assertLinkAcceptsFile({ acceptVideo }, { contentType, sizeBytes }), UnprocessableEntityException, contentType);
});
test('batchToken: vale 12 horas e só para o link que o emitiu; adulterado responde 403, nunca 500', () => {
  const crypto = new CryptoService({ get: () => 'a'.repeat(64) } as never), svc = new BatchTokenService(crypto), T0 = new Date('2027-01-10T12:00:00Z');
  const token = svc.issue({ batchId: 'b1', linkId: 'l1' }, T0), trocado = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0');
  assert.deepEqual(svc.verify(token, 'l1', new Date(T0.getTime() + 43_199_999)), { batchId: 'b1' });
  assert.throws(() => svc.verify(token, 'l1', new Date(T0.getTime() + 43_200_000)), ForbiddenException);
  for (const [bad, linkId] of [[token, 'l2'], ['', 'l1'], ['abc', 'l1'], ['aa:bb:cc', 'l1'], [trocado, 'l1'], [crypto.encrypt('não é json'), 'l1'], [crypto.encrypt('{"b":1}'), 'l1']])
    assert.throws(() => svc.verify(bad, linkId, T0), ForbiddenException, bad);
});

test('situação do link: revogado vence vencido; validade exata já conta como vencida', () => {
  const now = new Date('2027-01-10T12:00:00Z');
  assert.equal(uploadLinkState({ expiresAt: null, revokedAt: null }, now), 'ACTIVE');
  assert.equal(uploadLinkState({ expiresAt: new Date(now.getTime() + 1), revokedAt: null }, now), 'ACTIVE');
  assert.equal(uploadLinkState({ expiresAt: now, revokedAt: null }, now), 'EXPIRED');
  assert.equal(uploadLinkState({ expiresAt: now, revokedAt: now }, now), 'REVOKED');
});
