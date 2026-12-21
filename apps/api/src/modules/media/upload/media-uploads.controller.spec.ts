import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException, ForbiddenException, ValidationPipe } from '@nestjs/common';
import type { Type } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminUserRole, AdminUserStatus } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { VALIDATION_PIPE_OPTIONS } from '../../../validation-options';
import { MediaAccessGuard } from '../access/media-access.guard';
import { MediaUploadsController } from './media-uploads.controller';
import { BeginUploadDto } from './dto/begin-upload.dto';
import { UploadPartsDto } from './dto/upload-parts.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';

function member(permissions: AuthUser['permissions']): AuthUser {
  return {
    userId: 'u1',
    tenantId: 't1',
    tenantSlug: 'demo',
    email: 'a@b.c',
    role: AdminUserRole.TENANT_MEMBER,
    status: AdminUserStatus.ACTIVE,
    permissions,
  };
}

function check(method: string, user: AuthUser): boolean {
  const proto = MediaUploadsController.prototype as unknown as Record<string, (...a: never[]) => unknown>;
  const ctx = {
    getHandler: () => proto[method],
    getClass: () => MediaUploadsController,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  };
  return new MediaAccessGuard(new Reflector()).canActivate(ctx as never);
}

const HANDLERS = ['begin', 'parts', 'complete', 'poster', 'cancel'];

test('uploads: MEDIA:EDIT e MEDIA_PHOTOS:EDIT passam nos cinco handlers', () => {
  for (const user of [member({ MEDIA: 'EDIT' }), member({ MEDIA_PHOTOS: 'EDIT' })]) {
    for (const m of HANDLERS) assert.equal(check(m, user), true, m);
  }
});

test('uploads: MEDIA:VIEW e MEDIA_ADMIN:EDIT recebem 403', () => {
  for (const user of [member({ MEDIA: 'VIEW' }), member({ MEDIA_ADMIN: 'EDIT' })]) {
    for (const m of HANDLERS) assert.throws(() => check(m, user), ForbiddenException, m);
  }
});

const pipe = new ValidationPipe(VALIDATION_PIPE_OPTIONS);

async function messages(metatype: Type<unknown>, body: unknown): Promise<string[] | null> {
  try {
    await pipe.transform(body, { type: 'body', metatype });
  } catch (err) {
    assert.ok(err instanceof BadRequestException);
    return (err.getResponse() as { message: string[] }).message;
  }
  return null;
}

const BEGIN_BODY = {
  fileName: 'IMG_4821.jpg',
  contentType: 'image/jpeg',
  sizeBytes: 8421337,
  kind: 'PHOTO',
  collectionId: null,
  width: 6000,
  height: 4000,
  durationSeconds: null,
};

test('BeginUploadDto: corpo do exemplo da especificação passa; tenantId a mais e sizeBytes 0 são recusados', async () => {
  assert.equal(await messages(BeginUploadDto, BEGIN_BODY), null);
  const extra = await messages(BeginUploadDto, { ...BEGIN_BODY, tenantId: '22222222-2222-4222-8222-222222222222' });
  assert.ok(extra?.includes('property tenantId should not exist'), String(extra));
  assert.ok(await messages(BeginUploadDto, { ...BEGIN_BODY, sizeBytes: 0 }));
  assert.ok(await messages(BeginUploadDto, { ...BEGIN_BODY, contentType: 'jpeg' }));
});

test('UploadPartsDto: até 50 números; 51 é recusado', async () => {
  const fifty = Array.from({ length: 50 }, (_, i) => i + 1);
  assert.equal(await messages(UploadPartsDto, { numbers: fifty }), null);
  assert.ok(await messages(UploadPartsDto, { numbers: [...fifty, 51] }));
  assert.ok(await messages(UploadPartsDto, { numbers: [1, 1] }));
});

test('CompleteUploadDto: partes opcionais com number e etag', async () => {
  assert.equal(await messages(CompleteUploadDto, {}), null);
  assert.equal(await messages(CompleteUploadDto, { parts: [{ number: 1, etag: 'abc' }] }), null);
  assert.ok(await messages(CompleteUploadDto, { parts: [{ number: 1, etag: 'abc', size: 1 }] }));
});

/** Lê o limite `public` como o `ThrottlerGuard` lê: rota primeiro, depois a classe. */
function publicThrottle(method: string): { limit: unknown; ttl: unknown } {
  const handler = (MediaUploadsController.prototype as unknown as Record<string, () => unknown>)[method];
  const reflector = new Reflector();
  const targets = [handler, MediaUploadsController];
  return {
    limit: reflector.getAllAndOverride('THROTTLER:LIMITpublic', targets),
    ttl: reflector.getAllAndOverride('THROTTLER:TTLpublic', targets),
  };
}

test('uploads: as cinco rotas de envio têm o limite public de 600 por 60 s', () => {
  for (const method of HANDLERS) {
    assert.deepEqual(publicThrottle(method), { limit: 600, ttl: 60_000 }, method);
  }
});
