import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BadRequestException,
  ConflictException,
  GoneException,
} from '@nestjs/common';
import { CryptoService } from '../../../common/crypto.service';
import {
  assertDueDateInRange,
  lateByDays,
  nextRequestStatus,
  normalizePhone,
  todayInBrasilia,
} from './request-rules';
import { MediaFormTokenService } from './request-tokens';
import { whatsappUrl } from './request-links';

const at = (iso: string) => new Date(iso);
const crypto = new CryptoService({
  get: () => '0123456789abcdef'.repeat(4),
} as never);
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('urgência: dias até a data pedida menos o prazo mínimo do tipo; data pedida de hoje a 365 dias', () => {
  assert.deepEqual(
    [
      lateByDays('2026-12-24', 7, '2026-12-20'),
      lateByDays('2026-12-27', 7, '2026-12-20'),
      lateByDays('2026-12-20', 3, '2026-12-20'),
    ],
    [3, 0, 3],
  );
  for (const ok of ['2026-12-20', '2027-12-20'])
    assert.doesNotThrow(() => assertDueDateInRange(ok, '2026-12-20'));
  for (const bad of ['2026-12-19', '2027-12-21'])
    assert.throws(
      () => assertDueDateInRange(bad, '2026-12-20'),
      BadRequestException,
    );
});

test('hoje é o dia de Brasília, não o de UTC', () => {
  assert.equal(todayInBrasilia(at('2026-12-21T01:30:00Z')), '2026-12-20');
  assert.equal(todayInBrasilia(at('2026-12-21T03:00:00Z')), '2026-12-21');
});

test('situação do pedido: só as transições da tabela; o resto é 409', () => {
  assert.deepEqual(
    [
      nextRequestStatus('RECEIVED', 'REQUEST_INFO'),
      nextRequestStatus('NEEDS_INFO', 'REQUESTER_REPLY'),
    ],
    ['NEEDS_INFO', 'RECEIVED'],
  );
  for (const from of ['RECEIVED', 'NEEDS_INFO'] as const)
    assert.deepEqual(
      (['ACCEPT', 'REJECT', 'CANCEL'] as const).map((a) =>
        nextRequestStatus(from, a),
      ),
      ['ACCEPTED', 'REJECTED', 'CANCELED'],
    );
  assert.throws(
    () => nextRequestStatus('NEEDS_INFO', 'REQUEST_INFO'),
    ConflictException,
  );
  for (const from of ['ACCEPTED', 'REJECTED', 'CANCELED'] as const)
    for (const action of [
      'REQUEST_INFO',
      'REQUESTER_REPLY',
      'ACCEPT',
      'REJECT',
      'CANCEL',
    ] as const)
      assert.throws(() => nextRequestStatus(from, action), ConflictException);
});

test('telefone: máscara, espaços e +55 dão o mesmo número', () => {
  for (const raw of [
    '27999990000',
    '(27) 99999-0000',
    '+55 27 99999-0000',
    '5527999990000',
  ])
    assert.equal(normalizePhone(raw), '27999990000');
  assert.equal(normalizePhone('(55) 3222-1234'), '5532221234'); // DDD 55 não é o código do país
  assert.equal(
    whatsappUrl('27999990000', 'Olá'),
    'https://wa.me/5527999990000?text=Ol%C3%A1',
  );
});

test('formToken: vale 2 horas, só para a igreja que emitiu, e lixo vira 410', () => {
  const svc = new MediaFormTokenService(crypto);
  const { formToken, batchId } = svc.issue(A, at('2026-12-20T12:00:00Z'));
  assert.equal(
    svc.verify(formToken, A, at('2026-12-20T13:59:00Z')).batchId,
    batchId,
  );
  assert.throws(
    () => svc.verify(formToken, A, at('2026-12-20T14:00:01Z')),
    GoneException,
  );
  assert.throws(
    () => svc.verify(formToken, B, at('2026-12-20T12:01:00Z')),
    GoneException,
  );
  for (const bad of ['', 'lixo', 'aa:bb:cc', crypto.encrypt('não é json')])
    assert.throws(
      () => svc.verify(bad, A, at('2026-12-20T12:01:00Z')),
      GoneException,
    );
});
