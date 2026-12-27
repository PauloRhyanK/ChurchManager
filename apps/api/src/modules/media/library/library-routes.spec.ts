import { RequestMethod } from '@nestjs/common';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import { MediaModule } from '../media.module';

test('GET /assets/facets é registrada antes de GET /assets/:id', () => {
  const routes = (Reflect.getMetadata('controllers', MediaModule) as { prototype: Record<string, object> }[]).flatMap((c) =>
    Object.getOwnPropertyNames(c.prototype)
      .filter((m) => Reflect.getMetadata('method', c.prototype[m]) === RequestMethod.GET)
      .map((m) => `${Reflect.getMetadata('path', c)}/${Reflect.getMetadata('path', c.prototype[m])}`.replace(/\/+$/, '')),
  );
  const at = (end: string) => routes.findIndex((r) => r.endsWith(end));
  assert.ok(at('/assets/facets') >= 0 && at('/assets/:id') >= 0 && at('/assets/facets') < at('/assets/:id'));
});
