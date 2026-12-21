/**
 * Apoio dos specs da Mídia 2 (pedidos). Só teste: nada aqui é registrado no `MediaModule`.
 *
 * - `world()` monta os serviços da etapa sobre um banco em memória (`fakeDb`), com e-mail,
 *   envio de arquivo e auditoria falsos. Cada spec recria `w = world()` num `beforeEach`.
 * - Para estender (cada task acrescenta o seu pedaço, sem mexer no dos outros):
 *   1. model novo: o nome do delegate em `MODELS` e, se tiver, os padrões em `DEFAULTS` e as
 *      chaves únicas em `UNIQUE`;
 *   2. método ou filtro do Prisma que ainda não existe: em `table` ou `matches` (filtro
 *      desconhecido lança erro, para nenhum teste passar por engano);
 *   3. serviço novo: montado em `world()`, depois dos que ele usa, e devolvido no objeto final;
 *   4. dados de exemplo: funções que montam a linha com `newRow(model, campos)`.
 * - Nada de dado real: "Igreja Teste", "Fulano de Teste", e-mails `@exemplo.org`.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { BadRequestException, type Type, ValidationPipe } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { ThrottlerException, ThrottlerGuard, type ThrottlerStorage } from '@nestjs/throttler';
import { AdminUserRole, AdminUserStatus, type MediaAsset, type PermissionModule, Prisma } from '@prisma/client';
import { CryptoService } from '../../../common/crypto.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import { VALIDATION_PIPE_OPTIONS } from '../../../validation-options';
import type { PermissionMap } from '../../access/permissions';
import type { AuditRecordInput, AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import type { EmailMessage, Mailer } from '../../mail/mailer';
import { MediaAccessGuard } from '../access/media-access.guard';
import { MediaLinksService } from '../requests/request-links';
import { MediaFormTokenService } from '../requests/request-tokens';
import type { MediaUploadBegin, MediaUploadContext, MediaUploadFileInput } from '../upload/media-upload.types';
import { defaultPieceTypesData } from './media-piece-type-defaults';
import { MediaPieceTypesService } from './media-piece-types.service';
import { MediaTeamService } from './media-team.service';
import { MediaWorkflowSettingsService } from './media-workflow-settings.service';

export const TENANT = { id: '11111111-1111-4111-8111-111111111111', slug: 'igreja-teste', name: 'Igreja Teste' };
export const OTHER_TENANT = {
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'outra-igreja-teste',
  name: 'Outra Igreja Teste',
};
/** Relógio fixo: meio-dia em Brasília. */
export const NOW = new Date('2026-12-20T15:00:00Z');

/** Chave de teste do `CryptoService` (64 hex), sem relação com nenhum ambiente. */
const TEST_ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);

// ---------- permissões (de church/church-authorization.spec.ts, com MediaAccessGuard) ----------

export function member(perms: PermissionMap, tenantId: string = TENANT.id, userId = 'u1'): AuthUser {
  return {
    userId,
    tenantId,
    tenantSlug: tenantId === OTHER_TENANT.id ? OTHER_TENANT.slug : TENANT.slug,
    email: `${userId}@exemplo.org`,
    role: AdminUserRole.TENANT_MEMBER,
    status: AdminUserStatus.ACTIVE,
    permissions: perms,
  };
}

/** Roda o `MediaAccessGuard` como o Nest rodaria no handler; 403 sai como `ForbiddenException`. */
export function check(controller: { prototype: object }, method: string, user: AuthUser): boolean {
  const proto = controller.prototype as Record<string, (...a: never[]) => unknown>;
  assert.equal(typeof proto[method], 'function', `handler ${method} inexistente`);
  const ctx = {
    getHandler: () => proto[method],
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  };
  return new MediaAccessGuard(new Reflector()).canActivate(ctx as never);
}

// ---------- corpo das rotas (de church/church-dto-contract.spec.ts) ----------

const pipe = new ValidationPipe(VALIDATION_PIPE_OPTIONS);

/** Passa o corpo pelo mesmo `ValidationPipe` do `main.ts`. */
export async function parse<T>(metatype: Type<T>, body: unknown): Promise<T> {
  return (await pipe.transform(body, { type: 'body', metatype })) as T;
}

/** Mensagens do 400 do `ValidationPipe`, ou `null` se o corpo passou. */
export async function messages(metatype: Type<unknown>, body: unknown): Promise<string[] | null> {
  try {
    await parse(metatype, body);
  } catch (err) {
    assert.ok(err instanceof BadRequestException);
    const res = err.getResponse() as { message: string[] };
    return res.message;
  }
  return null;
}

// ---------- limite por IP (de common/public-rate-limit.spec.ts) ----------

/** Mesmos throttlers de `ThrottlerModule.forRoot` em app.module.ts. */
const THROTTLERS = [
  { name: 'public', ttl: 60_000, limit: 30 },
  { name: 'links', ttl: 60_000, limit: 20 },
  { name: 'platform', ttl: 60_000, limit: 10 },
];

/** Storage em memória: conta os hits por chave, sem timers. */
export function memoryStorage(): ThrottlerStorage {
  const hits = new Map<string, number>();
  return {
    async increment(key: string, ttl: number, limit: number) {
      const totalHits = (hits.get(key) ?? 0) + 1;
      hits.set(key, totalHits);
      const isBlocked = totalHits > limit;
      return {
        totalHits,
        timeToExpire: ttl / 1000,
        isBlocked,
        timeToBlockExpire: isBlocked ? ttl / 1000 : 0,
      };
    },
  };
}

/** Quantos pedidos do mesmo IP passam no handler antes do 429. */
export async function allowedPerMinute(
  controller: new (...args: never[]) => object,
  handlerName: string,
): Promise<number> {
  const guard = new ThrottlerGuard(
    THROTTLERS.map((t) => ({ ...t })),
    memoryStorage(),
    new Reflector(),
  );
  await guard.onModuleInit();
  const handler = (controller.prototype as Record<string, unknown>)[handlerName];
  assert.equal(typeof handler, 'function', `handler ${handlerName} inexistente`);
  const context = {
    getClass: () => controller,
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => ({ ip: '203.0.113.7', headers: {} }),
      getResponse: () => ({ header: () => undefined }),
    }),
  } as unknown as Parameters<ThrottlerGuard['canActivate']>[0];

  for (let i = 0; i < 1_000; i += 1) {
    try {
      await guard.canActivate(context);
    } catch (err) {
      assert.ok(err instanceof ThrottlerException);
      return i;
    }
  }
  return Infinity;
}

// ---------- banco em memória ----------

/** Linha do banco falso: solta de propósito, para o spec montar só os campos que importam. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

/** Delegates do banco falso (nome do model como no `PrismaClient`). Cada task acrescenta os seus. */
export const MODELS = ['adminUser', 'mediaPieceType', 'mediaWorkflowSettings', 'mediaRequestItem', 'mediaTask'] as const;
export type Model = (typeof MODELS)[number];

/** Padrões do schema que o banco preencheria no `create`. */
const DEFAULTS: Partial<Record<Model, () => Row>> = {
  mediaPieceType: () => ({
    description: null,
    minLeadDays: 7,
    extraQuestions: [],
    defaultChecklist: [],
    approvalChain: [],
    showInBriefing: true,
    active: true,
    sortOrder: 0,
  }),
  mediaWorkflowSettings: () => ({
    briefingEnabled: true,
    briefingIntro: null,
    notifyEmails: [],
    approvalDueDays: 2,
    maxRoundsBeforeAlert: 3,
  }),
};

/** Chaves únicas (`@unique` e `@@unique`): repetir dá P2002, como no banco. */
const UNIQUE: Partial<Record<Model, string[][]>> = {
  adminUser: [['email']],
  mediaPieceType: [['tenantId', 'name']],
  mediaWorkflowSettings: [['tenantId']],
};

export type Write = { model: Model; op: string; args: unknown };

const defined = (data: Row): Row => Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));

/** Linha completa: `id`, padrões do model e `createdAt`/`updatedAt` em `NOW`; `data` vence. */
export function newRow(model: Model, data: Row): Row {
  return {
    id: randomUUID(),
    ...DEFAULTS[model]?.(),
    createdAt: new Date(NOW),
    updatedAt: new Date(NOW),
    ...defined(data),
  };
}

const unsupported = (what: string) =>
  new Error(`fakeDb: "${what}" ainda não existe; acrescente em media/settings/testing.ts`);

const isObject = (v: unknown): v is Row =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);

const same = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;

/** Filtros de campo já implementados. */
const SCALAR_FILTERS = ['equals', 'in', 'not', 'mode'];
/** Os outros operadores do Prisma: aparecer um deles lança erro em vez de virar relação. */
const OTHER_PRISMA_FILTERS = [
  ...['notIn', 'lt', 'lte', 'gt', 'gte', 'contains', 'startsWith', 'endsWith', 'search'],
  ...['has', 'hasEvery', 'hasSome', 'isEmpty', 'every', 'none', 'is', 'isNot'],
];

const isScalar = (v: unknown) => v instanceof Date || (v !== null && v !== undefined && typeof v !== 'object');

/**
 * `where` do Prisma: igualdade, `AND`/`OR`/`NOT`, `equals`/`in`/`not` (com `mode`), relação 1:1 e `some`.
 * Chave composta (`tenantId_name: {…}`) não existe: no `where`, os campos soltos.
 */
export function matches(row: Row, where: Row | undefined): boolean {
  return Object.entries(where ?? {}).every(([key, cond]) => {
    if (cond === undefined) return true;
    if (key === 'AND') return [cond].flat().every((w: Row) => matches(row, w));
    if (key === 'OR') return (cond as Row[]).some((w) => matches(row, w));
    if (key === 'NOT') return ![cond].flat().some((w: Row) => matches(row, w));
    return matchField(row[key], cond);
  });
}

function matchField(value: unknown, cond: unknown): boolean {
  if (!isObject(cond)) return same(value, cond);
  if (Array.isArray(value)) {
    // relação 1:N
    const { some, ...rest } = cond;
    const other = Object.keys(rest)[0];
    if (other || some === undefined) throw unsupported(other ?? 'filtro de lista');
    return value.some((item: Row) => matches(item, some));
  }
  const keys = Object.keys(cond);
  if (isScalar(value) || keys.some((k) => SCALAR_FILTERS.includes(k) || OTHER_PRISMA_FILTERS.includes(k))) {
    return matchScalar(value, cond);
  }
  return isObject(value) && matches(value, cond); // relação 1:1
}

function matchScalar(value: unknown, filter: Row): boolean {
  const other = Object.keys(filter).find((k) => !SCALAR_FILTERS.includes(k));
  if (other) throw unsupported(other);
  const fold = (v: unknown) => (filter.mode === 'insensitive' && typeof v === 'string' ? v.toLowerCase() : v);
  if ('equals' in filter && !same(fold(value), fold(filter.equals))) return false;
  if ('in' in filter && !(filter.in as unknown[]).some((v) => same(fold(value), fold(v)))) return false;
  if ('not' in filter && matchField(value, filter.not)) return false;
  return true;
}

type OrderBy = Row | Row[] | undefined;

/** Como o Postgres: nulos por último em `asc` e primeiro em `desc`; empate mantém a ordem de inserção. */
function sortRows(rows: Row[], orderBy: OrderBy): Row[] {
  const keys = [orderBy ?? []].flat().flatMap((o: Row) => Object.entries(o));
  for (const [field, dir] of keys) if (dir !== 'asc' && dir !== 'desc') throw unsupported(`orderBy.${field}`);
  const compare = (a: unknown, b: unknown) => {
    if (a === b) return 0;
    if (a === null || a === undefined) return 1;
    if (b === null || b === undefined) return -1;
    return (a as number) < (b as number) ? -1 : (a as number) > (b as number) ? 1 : 0;
  };
  return [...rows].sort((a, b) => {
    for (const [field, dir] of keys) {
      const c = compare(a[field], b[field]);
      if (c) return dir === 'desc' ? -c : c;
    }
    return 0;
  });
}

/** `select` só de campos (`{ campo: true }`); sem `select`, cópia da linha inteira. */
function project(row: Row, select: Row | undefined): Row {
  if (!select) return { ...row };
  return Object.fromEntries(
    Object.entries(select)
      .filter(([, on]) => on)
      .map(([field, on]) => {
        if (on !== true) throw unsupported(`select.${field}`);
        return [field, row[field]];
      }),
  );
}

const prismaError = (code: 'P2002' | 'P2025', message: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError(`fakeDb: ${message}`, { code, clientVersion: 'fake', meta });

type FindArgs = { where?: Row; orderBy?: OrderBy; select?: Row };

/** Delegate de um model sobre `rows`. Toda escrita entra em `writes`. */
function table(model: Model, rows: Row[], writes: Write[]) {
  const write = (op: string, args: unknown) => writes.push({ model, op, args });
  const filter = (where?: Row) => rows.filter((r) => matches(r, where));
  const findOne = (where: Row) => {
    const row = rows.find((r) => matches(r, where));
    if (!row) throw prismaError('P2025', `${model} não encontrado`);
    return row;
  };
  const assertUnique = (row: Row, self?: Row) => {
    for (const fields of UNIQUE[model] ?? []) {
      if (rows.some((r) => r !== self && fields.every((f) => same(r[f], row[f])))) {
        throw prismaError('P2002', `${model} repetido em ${fields.join(', ')}`, { target: fields });
      }
    }
  };
  const insert = (data: Row) => {
    const row = newRow(model, data);
    assertUnique(row);
    rows.push(row);
    return row;
  };
  const patch = (row: Row, data: Row) => {
    const next = { ...row, updatedAt: new Date(NOW), ...defined(data) };
    assertUnique(next, row);
    return Object.assign(row, next);
  };

  return {
    async findMany(args: FindArgs = {}) {
      return sortRows(filter(args.where), args.orderBy).map((r) => project(r, args.select));
    },
    async findFirst(args: FindArgs = {}) {
      const [row] = sortRows(filter(args.where), args.orderBy);
      return row ? project(row, args.select) : null;
    },
    async findUnique(args: { where: Row; select?: Row }) {
      const row = rows.find((r) => matches(r, args.where));
      return row ? project(row, args.select) : null;
    },
    async count(args: { where?: Row } = {}) {
      return filter(args.where).length;
    },
    async create(args: { data: Row; select?: Row }) {
      write('create', args);
      return project(insert(args.data), args.select);
    },
    async createMany(args: { data: Row[]; skipDuplicates?: boolean }) {
      write('createMany', args);
      let count = 0;
      for (const data of args.data) {
        try {
          insert(data);
          count += 1;
        } catch (e) {
          const duplicate = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
          if (!(duplicate && args.skipDuplicates)) throw e;
        }
      }
      return { count };
    },
    async update(args: { where: Row; data: Row; select?: Row }) {
      write('update', args);
      return project(patch(findOne(args.where), args.data), args.select);
    },
    async upsert(args: { where: Row; create: Row; update: Row; select?: Row }) {
      write('upsert', args);
      const row = rows.find((r) => matches(r, args.where));
      return project(row ? patch(row, args.update) : insert(args.create), args.select);
    },
    async delete(args: { where: Row }) {
      write('delete', args);
      const row = findOne(args.where);
      rows.splice(rows.indexOf(row), 1);
      return { ...row };
    },
  };
}

type Table = ReturnType<typeof table>;

/**
 * Banco em memória com a forma do `PrismaClient` que os serviços usam. `rows.<model>` é o próprio
 * armazenamento (o spec pode empurrar e alterar linhas); `writes` lista cada escrita; `locks`
 * guarda a chave de cada `pg_advisory_xact_lock`. `$transaction(fn)` só chama `fn(db)`: sem
 * desfazer nada se `fn` falhar.
 */
export function fakeDb() {
  const rows = Object.fromEntries(MODELS.map((m) => [m, [] as Row[]])) as Record<Model, Row[]>;
  const writes: Write[] = [];
  const locks: string[] = [];
  const delegates = Object.fromEntries(MODELS.map((m) => [m, table(m, rows[m], writes)])) as Record<Model, Table>;
  const db = {
    ...delegates,
    rows,
    writes,
    locks,
    /** `` tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))` ``: guarda `key`. */
    async $executeRaw(_sql: TemplateStringsArray, ...values: unknown[]): Promise<number> {
      locks.push(String(values[0]));
      return 0;
    },
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn(db);
    },
  };
  return db;
}

export type FakeDb = ReturnType<typeof fakeDb>;

/**
 * Usuário do painel. `modules` vira um grupo de permissões com esses módulos, na forma que o
 * filtro de `MediaTeamService` lê (`permissionGroups[].group.entries[].module`).
 */
export function adminUserRow(o: {
  id?: string;
  tenantId?: string;
  name?: string | null;
  email?: string;
  role?: AdminUserRole;
  status?: AdminUserStatus;
  modules?: PermissionModule[];
}): Row {
  const id = o.id ?? randomUUID();
  return newRow('adminUser', {
    id,
    tenantId: o.tenantId ?? TENANT.id,
    name: 'name' in o ? o.name : 'Fulano de Teste',
    email: o.email ?? `${id}@exemplo.org`,
    role: o.role ?? AdminUserRole.TENANT_MEMBER,
    status: o.status ?? AdminUserStatus.ACTIVE,
    permissionGroups: (o.modules ?? []).length
      ? [{ group: { entries: (o.modules ?? []).map((module) => ({ module, level: 'EDIT' })) } }]
      : [],
  });
}

// ---------- dependências falsas ----------

type UploadCall =
  | { method: 'begin'; ctx: MediaUploadContext; file: MediaUploadFileInput }
  | { method: 'complete'; ctx: MediaUploadContext; assetId: string };

/** `MediaUploadService` falso: guarda as chamadas em `calls` e responde como o envio simples. */
function fakeUploads() {
  const calls: UploadCall[] = [];
  return {
    calls,
    async begin(ctx: MediaUploadContext, file: MediaUploadFileInput): Promise<MediaUploadBegin> {
      calls.push({ method: 'begin', ctx, file });
      return {
        assetId: randomUUID(),
        mode: 'single',
        uploadUrl: 'https://armazenamento.exemplo.org/envio',
        expiresAt: new Date(NOW.getTime() + 15 * 60_000).toISOString(),
      };
    },
    async complete(ctx: MediaUploadContext, assetId: string): Promise<MediaAsset> {
      calls.push({ method: 'complete', ctx, assetId });
      return { id: assetId, tenantId: ctx.tenantId } as MediaAsset;
    },
  };
}

/** Só a chave de teste: sem `ADMIN_WEB_BASE_URL`, os links saem em `http://localhost:5173`. */
function fakeConfig(values: Record<string, string> = { ENCRYPTION_KEY: TEST_ENCRYPTION_KEY }): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

/** "Igreja Teste" pronta: os seis tipos padrão e o fluxo avisando a coordenação. Não conta em `writes`. */
function seedChurch(db: FakeDb): void {
  db.rows.mediaPieceType.push(...defaultPieceTypesData(TENANT.id).map((d) => newRow('mediaPieceType', d)));
  db.rows.mediaWorkflowSettings.push(
    newRow('mediaWorkflowSettings', { tenantId: TENANT.id, notifyEmails: ['coord@exemplo.org'] }),
  );
}

export type WorldOptions = {
  /** Sem a "Igreja Teste" semeada. */
  empty?: boolean;
  /** Troca o `Mailer` (com ele, `sent` fica vazio). */
  mailer?: Mailer;
};

export function world(opts: WorldOptions = {}) {
  const db = fakeDb();
  if (!opts.empty) seedChurch(db);
  const prisma = db as unknown as PrismaService;

  const sent: EmailMessage[] = [];
  const mailer: Mailer = opts.mailer ?? {
    async send(message: EmailMessage) {
      sent.push(message);
    },
  };
  const audit: AuditRecordInput[] = [];
  const auditService = {
    async record(input: AuditRecordInput) {
      audit.push(input);
    },
  } as unknown as AuditService;
  const uploads = fakeUploads();
  const config = fakeConfig();
  const crypto = new CryptoService(config);

  // Task 3: configuração, equipe, tokens e links.
  const team = new MediaTeamService(prisma);
  const pieceTypes = new MediaPieceTypesService(prisma, auditService, team);
  const workflow = new MediaWorkflowSettingsService(prisma, auditService);
  const tokens = new MediaFormTokenService(crypto);
  const links = new MediaLinksService(config);
  // Tasks seguintes: o seu serviço aqui, depois dos que ele usa (`uploads` entra como
  // `uploads as unknown as MediaUploadService`), e devolvido abaixo.

  return {
    db,
    prisma,
    sent,
    mailer,
    audit,
    auditService,
    uploads,
    config,
    crypto,
    team,
    pieceTypes,
    workflow,
    tokens,
    links,
  };
}

export type World = ReturnType<typeof world>;
