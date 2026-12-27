import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import sharp from 'sharp';
import { fakeImage } from './engine/fake-face-engine';
import { prepareReferencePhoto } from './face-enrollments.service';
import {
  ACTOR, adult, assertNoIoInTx, enrolled, facesWorld, KEY_1, M1, M2, TENANT_A, TENANT_B, yearsAgo, type FacesWorld,
} from './testing/faces-world';

const send = (w: FacesWorld, memberId: string, file?: Buffer, birthDate?: string) =>
  w.enrollments.create(TENANT_A, ACTOR, { memberId, method: 'IN_PERSON', birthDate, file: file ?? fakeImage([{ person: memberId }]) });
const nothing = (w: FacesWorld) =>
  assert.deepEqual([w.db.mediaFaceEnrollment.length, w.db.memberConsent.length, w.storage.objects.size], [0, 0, 0]);

test('menor de 18 não é cadastrado e nada é gravado', async () => {
  const w = await facesWorld({ members: [{ id: M1, birthDate: yearsAgo(17) }] });
  await assert.rejects(
    () => send(w, M1),
    (e) => e instanceof UnprocessableEntityException && e.message === 'A busca por rosto é só para maiores de 18 anos.',
  );
  // Informar outra data não passa por cima da ficha.
  await assert.rejects(() => send(w, M1, undefined, '1980-01-01'), UnprocessableEntityException);
  nothing(w);
  assert.equal(w.engine.calls.length, 0);
});

test('ficha sem data de nascimento: pede a data, recusa menor e guarda a informada só no cadastro', async () => {
  const w = await facesWorld({ members: [{ id: M1, birthDate: null }] });
  await assert.rejects(() => send(w, M1), /Informe a data de nascimento\./);
  await assert.rejects(() => send(w, M1, undefined, yearsAgo(10).toISOString().slice(0, 10)), UnprocessableEntityException);
  nothing(w);
  await send(w, M1, undefined, '1990-05-02');
  assert.equal(w.db.mediaFaceEnrollment[0].declaredBirthDate.toISOString().slice(0, 10), '1990-05-02');
  assert.equal(w.db.member[0].birthDate, null);
});

test('foto que não serve: 422 com o motivo e nada gravado', async () => {
  const w = await facesWorld({ members: [adult(M1)] });
  await assert.rejects(() => send(w, M1, fakeImage([])), /Não encontramos um rosto na foto\./);
  await assert.rejects(() => send(w, M1, fakeImage([{ person: 'a' }, { person: 'b' }])), /Há mais de um rosto na foto\./);
  await assert.rejects(() => send(w, M1, fakeImage([{ person: 'a', brightness: 5 }])), /A foto está escura ou borrada\./);
  nothing(w);
});

test('a foto guardada é um JPEG girado, de até 1280 px e sem os dados do arquivo', async () => {
  const original = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#888' } })
    .jpeg()
    .withExif({ IFD0: { Copyright: 'segredo' } })
    .withMetadata({ orientation: 6 })
    .toBuffer();
  const meta = await sharp(await prepareReferencePhoto(original)).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height, meta.exif, meta.orientation], ['jpeg', 640, 1280, undefined, undefined]);
  await assert.rejects(() => prepareReferencePhoto(Buffer.from('%PDF-1.4')), BadRequestException);
  await assert.rejects(() => prepareReferencePhoto(original.subarray(0, 200)), BadRequestException);
});

test('cadastro válido nasce ativo, com consentimento e foto na pasta própria; a resposta não leva a chave', async () => {
  const w = await facesWorld({ members: [adult(M1)] });
  const dto = await send(w, M1);
  const row = w.db.mediaFaceEnrollment[0];
  assert.deepEqual([row.status, row.source, dto.consent?.method, w.db.memberConsent[0].purpose], ['ACTIVE', 'PANEL', 'IN_PERSON', 'PHOTO_SEARCH']);
  assert.match(row.photoKey, new RegExp(`^tenants/${TENANT_A}/media/face-ref/[0-9a-f-]+\\.jpg$`));
  assert.equal(JSON.stringify(dto).includes(row.photoKey), false);
  assert.doesNotMatch(JSON.stringify(w.audit.records), /face-ref/);
  assertNoIoInTx(w);
});

test('consentimento dado antes pela ficha é reaproveitado', async () => {
  const w = await facesWorld({ members: [adult(M1)], consents: [{ id: 'c-1', memberId: M1, purpose: 'PHOTO_SEARCH' }] });
  await send(w, M1);
  assert.deepEqual([w.db.memberConsent.length, w.db.mediaFaceEnrollment[0].consentId], [1, 'c-1']);
});

test('consentimento retirado enquanto a foto subia: o cadastro não nasce e a foto não fica', async () => {
  const w = await facesWorld({ members: [adult(M1)], consents: [{ id: 'c-1', memberId: M1, purpose: 'PHOTO_SEARCH' }] });
  // A pessoa revoga entre a leitura do consentimento e a gravação do cadastro.
  const find = w.prisma.memberConsent.findFirst;
  let reads = 0;
  w.prisma.memberConsent.findFirst = async (args: never) => {
    const found = await find(args);
    if ((reads += 1) === 1) w.db.memberConsent[0].revokedAt = new Date();
    return found;
  };
  await assert.rejects(() => send(w, M1), ConflictException);
  assert.deepEqual([w.db.mediaFaceEnrollment.length, w.storage.objects.size], [0, 0]);
});

test('arquivada, falecida, já cadastrada ou motor desligado: recusa', async () => {
  const w = await facesWorld({
    ...enrolled(M1),
    members: [adult(M1), { ...adult(M2), archivedAt: new Date() }],
  });
  await assert.rejects(() => send(w, M1), ConflictException);
  await assert.rejects(() => send(w, M2), UnprocessableEntityException);
  Object.assign(w.db.member[1], { archivedAt: null, status: 'DECEASED' });
  await assert.rejects(() => send(w, M2), UnprocessableEntityException);
  const off = await facesWorld({ engineOff: true, members: [adult(M1)] });
  await assert.rejects(() => send(off, M1), ServiceUnavailableException);
  assert.deepEqual(off.enrollments.engineInfo(), { engine: 'off', enabled: false });
});

test('trocar a foto apaga a antiga; se o storage falhar, nada muda', async () => {
  const w = await facesWorld(enrolled(M1));
  w.storage.failDelete = true;
  await assert.rejects(() => w.enrollments.replacePhoto(TENANT_A, ACTOR, 'e-1', fakeImage([{ person: M1 }])));
  assert.equal(w.db.mediaFaceEnrollment[0].photoKey, KEY_1);
  w.storage.failDelete = false;
  await w.enrollments.replacePhoto(TENANT_A, ACTOR, 'e-1', fakeImage([{ person: M1 }]));
  const key = w.db.mediaFaceEnrollment[0].photoKey;
  assert.deepEqual([key === KEY_1, w.storage.objects.has(KEY_1), w.storage.objects.has(key)], [false, false, true]);
  assertNoIoInTx(w);
});

test('uma igreja não lê nem troca o cadastro de outra', async () => {
  const w = await facesWorld({ members: [adult(M1)], enrollments: [{ id: 'e-1', memberId: M1 }] });
  await assert.rejects(() => w.enrollments.get(TENANT_B, 'e-1'), NotFoundException);
  await assert.rejects(() => w.enrollments.replacePhoto(TENANT_B, ACTOR, 'e-1', fakeImage([{ person: M1 }])), NotFoundException);
  await assert.rejects(() => w.enrollments.revoke(TENANT_B, ACTOR, 'e-1', 'x'), NotFoundException);
  await assert.rejects(
    () => w.enrollments.create(TENANT_B, ACTOR, { memberId: M1, method: 'IN_PERSON', file: fakeImage([{ person: M1 }]) }),
    NotFoundException,
  );
  assert.equal((await w.enrollments.lookup(TENANT_B, '')).items.length, 0);
  assert.equal((await w.enrollments.list(TENANT_B, { page: 1, limit: 20 })).total, 0);
});
