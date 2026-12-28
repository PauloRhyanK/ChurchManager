import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMediaPhotoExternalReference } from './media-photo-external-reference';
import { isValidOfferAmount } from './photo-offer.constants';

const ORDER_ID = '00000000-0000-4000-8000-00000000000a';

test('faixa do valor: R$ 5 a R$ 150, de R$ 1 em R$ 1', () => {
  for (const ok of [500, 600, 2000, 15000]) assert.equal(isValidOfferAmount(ok), true, String(ok));
  for (const bad of [0, -500, 499, 550, 15001, 20.5, '2000', null, Number.NaN]) assert.equal(isValidOfferAmount(bad), false, String(bad));
});

test('referência externa da cobrança', () => {
  assert.equal(buildMediaPhotoExternalReference('igreja-teste', ORDER_ID), `cm|media-photo|v1|igreja-teste|${ORDER_ID}`);
});
