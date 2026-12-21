import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { VALIDATION_PIPE_OPTIONS } from '../../../validation-options';
import { FacetsQueryDto, ListAssetsQueryDto, UpdateCollectionDto } from './dto/library.dto';
import { buildAssetOrderBy, buildAssetWhere } from './library-query';

const T = 'tenant-1';
const q = (over: Partial<ListAssetsQueryDto> = {}) => Object.assign(new ListAssetsQueryDto(), over);
const parse = async <C extends object>(cls: new () => C, plain: object) => {
  const dto = plainToInstance(cls, plain, VALIDATION_PIPE_OPTIONS.transformOptions);
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
  return { dto, errors };
};

test('padrão: só o acervo, ativos, não arquivados, 60 por vez; arquivados abrem as outras situações', () => {
  assert.deepEqual([q().limit, buildAssetWhere(T, q(), undefined)], [60, { tenantId: T, inLibrary: true, archivedAt: null, status: { in: ['ACTIVE'] } }]);
  const arch = buildAssetWhere(T, q({ archived: true }), undefined);
  assert.deepEqual([arch.archivedAt, arch.status], [{ not: null }, { in: ['ACTIVE', 'IN_REVIEW', 'REJECTED', 'FAILED'] }]);
});

test('achar por coleção, por todas as etiquetas e por texto; ordem padrão pela data da foto', () => {
  assert.deepEqual([buildAssetWhere(T, q(), ['c1', 'c2']).collectionId, buildAssetWhere(T, q(), null).collectionId], [{ in: ['c1', 'c2'] }, null]);
  assert.deepEqual(buildAssetWhere(T, q({ tagIds: ['t1', 't2'] }), undefined).AND, [{ tags: { some: { tagId: 't1' } } }, { tags: { some: { tagId: 't2' } } }]);
  const c = { contains: 'retiro', mode: 'insensitive' };
  assert.deepEqual(buildAssetWhere(T, q({ q: 'retiro' }), undefined).OR, [{ title: c }, { originalName: c }, { creditName: c }, { tags: { some: { tag: { name: c } } } }]);
  assert.deepEqual(buildAssetOrderBy({}), [{ capturedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'desc' }]);
});

test('dia da foto em horário de Brasília: 22h de sábado entra no filtro de sábado', () => {
  const w = buildAssetWhere(T, q({ capturedFrom: '2026-11-14', capturedTo: '2026-11-14' }), undefined);
  assert.deepEqual(w.capturedAt, { gte: new Date('2026-11-14T03:00:00.000Z'), lt: new Date('2026-11-15T03:00:00.000Z') });
});

test('sem filtros opcionais não sobra chave undefined e as demais ordens têm desempate', () => {
  const w = buildAssetWhere(T, q(), undefined);
  assert.deepEqual(Object.keys(w).sort(), ['archivedAt', 'inLibrary', 'status', 'tenantId']);
  assert.deepEqual(buildAssetOrderBy({ sort: 'created' }), [{ createdAt: 'desc' }, { id: 'desc' }]);
  assert.deepEqual(buildAssetOrderBy({ sort: 'title' }), [{ title: 'asc' }, { id: 'asc' }]);
  assert.deepEqual(buildAssetOrderBy({ sort: 'captured', dir: 'asc' })[0], { capturedAt: { sort: 'asc', nulls: 'last' } });
});

test('DTO: "false" desliga includeChildren, "true" liga archived, listas aceitam vírgula', async () => {
  const { dto, errors } = await parse(ListAssetsQueryDto, { includeChildren: 'false', archived: 'true', kind: 'PHOTO,VIDEO', limit: '60' });
  assert.deepEqual(errors, []);
  assert.equal(dto.includeChildren, false);
  assert.equal(dto.archived, true);
  assert.deepEqual(dto.kind, ['PHOTO', 'VIDEO']);
  assert.equal((await parse(ListAssetsQueryDto, {})).dto.includeChildren, true);
});

test('DTO: situação fora do acervo, data inválida e coleção malformada são rejeitadas', async () => {
  assert.ok((await parse(ListAssetsQueryDto, { status: 'UPLOADING' })).errors.length > 0);
  assert.ok((await parse(ListAssetsQueryDto, { capturedFrom: '2026-02-31' })).errors.length > 0);
  assert.ok((await parse(ListAssetsQueryDto, { collectionId: 'abc' })).errors.length > 0);
  assert.deepEqual((await parse(ListAssetsQueryDto, { collectionId: 'none' })).errors, []);
});

test('DTO das contagens: includeChildren também lê a string crua', async () => {
  const { dto, errors } = await parse(FacetsQueryDto, { includeChildren: 'false' });
  assert.deepEqual(errors, []);
  assert.equal(dto.includeChildren, false);
});

test('ordem da coleção: inteiro de 0 a 1.000.000 (valor enorme estouraria o int do banco)', async () => {
  const errorsOf = async (sortOrder: unknown) => (await parse(UpdateCollectionDto, { sortOrder })).errors.map((e) => e.property);
  assert.deepEqual(
    [await errorsOf(0), await errorsOf(1_000_000), await errorsOf(1_000_001), await errorsOf(2 ** 31), await errorsOf(-1), await errorsOf(1.5)],
    [[], [], ['sortOrder'], ['sortOrder'], ['sortOrder'], ['sortOrder']],
  );
});
