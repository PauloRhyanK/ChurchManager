import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ValidationPipe } from '@nestjs/common';
import { VALIDATION_PIPE_OPTIONS } from '../../../validation-options';
import { InsightsQueryDto } from './insights-query.dto';

// O build emite o tipo do campo, e é ele que liga a conversão implícita; o tsx dos testes não emite.
Reflect.defineMetadata('design:type', Boolean, InsightsQueryDto.prototype, 'compare');

const parse = (query: Record<string, string>) =>
  new ValidationPipe(VALIDATION_PIPE_OPTIONS).transform(query, { type: 'query', metatype: InsightsQueryDto });

test('a comparação só liga com `true`, na validação que a API usa', async () => {
  assert.equal((await parse({ compare: 'true' })).compare, true);
  assert.equal((await parse({ compare: 'false' })).compare, false);
  assert.equal((await parse({})).compare, undefined);
  await assert.rejects(() => parse({ compare: 'sim' }));
});
