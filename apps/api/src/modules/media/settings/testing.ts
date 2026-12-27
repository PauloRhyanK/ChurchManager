/**
 * Apoio dos specs da Mídia 2 (pedidos). Só teste: nada aqui é registrado no `MediaModule`.
 *
 * - `world()` monta os serviços da etapa sobre um banco em memória (`fakeDb`), com e-mail,
 *   envio de arquivo e auditoria falsos. Cada spec recria `w = world()` num `beforeEach`.
 * - Para estender (cada task acrescenta o seu pedaço, sem mexer no dos outros):
 *   1. model novo: o nome do delegate em `MODELS` e, se tiver, os padrões em `DEFAULTS` e as
 *      chaves únicas em `UNIQUE` (campos, relações e colunas Json saem do schema do Prisma);
 *   2. método, argumento, filtro ou operador do Prisma que ainda não existe: em `table` ou
 *      `checkWhere`/`evaluate`. O que o banco falso não entende lança erro (campo que o model
 *      não tem, filtro não implementado, relação sem os dados na linha, `include` de relação que a
 *      linha não traz, `{ increment: 1 }`, `{ create: [...] }`…), para nenhum teste passar ou falhar por engano.
 *      Exceção: relação lista (`some`/`none`) sem os dados na linha é lida da tabela do outro
 *      model, pela chave estrangeira do schema, se ele estiver em `MODELS`;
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
import type { PrivateStorageService } from '../../storage/private-storage.service';
import { ApprovalLinksService } from '../approvals/approval-links.service';
import { MediaAccessGuard } from '../access/media-access.guard';
import { MediaRequestAcceptService } from '../requests/media-request-accept.service';
import { MediaRequestNotifier } from '../requests/media-request-notifier';
import type { MediaAssetRow } from '../assets/media-asset.dto';
import type { MediaAssetsService } from '../assets/media-assets.service';
import type { RequestBodyDto, RequestItemDto } from '../requests/media-requests.dto';
import { MediaRequestsService } from '../requests/media-requests.service';
import { PublicBriefingService } from '../requests/public-briefing.service';
import { RequestAttachmentsCleanup } from '../requests/request-attachments.cleanup';
import { MediaLinksService } from '../requests/request-links';
import { MediaFormTokenService, hashTrackingToken, newTrackingToken } from '../requests/request-tokens';
import { RequestTrackingService } from '../requests/request-tracking.service';
import { TaskNotificationsService } from '../tasks/task-notifications.service';
import { MediaTaskHistoryService } from '../tasks/media-task-history.service';
import type { MediaRulesService, TaskEventInput } from '../rules/media-rules.service';
import type { MediaUploadService } from '../upload/media-upload.service';
import type { MediaUploadBegin, MediaUploadContext, MediaUploadFileInput } from '../upload/media-upload.types';
import { MediaRoutineRegistry } from '../worker/media-routine.registry';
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
export const MODELS = [
  'adminUser',
  'mediaPieceType',
  'mediaWorkflowSettings',
  'mediaRequestItem',
  'mediaTask',
  // Task 4: pedido, anexos e o que o pedido referencia.
  'mediaRequest',
  'mediaRequestAttachment',
  'mediaAsset',
  'ministry',
  'event',
  // Task 5: o que referencia um arquivo (a limpeza dos anexos soltos filtra por `none`).
  'mediaTaskAsset',
  'mediaDeliverableFile',
  // Task 6: conversa do pedido (o acompanhamento lê e grava).
  'mediaRequestMessage',
  // Task 7: a igreja (nome no WhatsApp e nos avisos do painel).
  'tenant',
  // Task 8: checklist e histórico das demandas.
  'mediaTaskChecklistItem',
  'mediaTaskEvent',
  // Aprovação (etapa 4): versões, etapas, comentários no ponto e a coleção da demanda.
  'mediaDeliverable',
  'mediaApprovalStep',
  'mediaAnnotation',
  'mediaCollection',
  // Regras automáticas, fila e álbuns da visão geral (etapa 9).
  'mediaRule',
  'mediaRuleRun',
  'mediaJob',
  'mediaAlbum',
] as const;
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
  mediaRequest: () => ({
    status: 'RECEIVED',
    urgent: false,
    urgentReason: null,
    requesterEmail: null,
    ministryId: null,
    ministryOther: null,
    eventId: null,
    audience: null,
    mandatoryText: null,
    referenceLinks: [],
    channels: [],
    campaignStartDate: null,
    approverName: null,
    approverPhone: null,
    approverEmail: null,
    triagedById: null,
    triagedByName: null,
    triagedAt: null,
    rejectReason: null,
  }),
  mediaRequestItem: () => ({ quantity: 1, answers: {}, notes: null, lateByDays: 0 }),
  mediaAsset: () => ({
    status: 'UPLOADING',
    usage: 'INTERNAL',
    inLibrary: true,
    description: null,
    thumbKey: null,
    webKey: null,
    watermarkKey: null,
    collectionId: null,
    ministryId: null,
    eventId: null,
    uploadLinkId: null,
    uploadBatchId: null,
    uploadedById: null,
    uploadedByName: null,
    archivedAt: null,
  }),
  ministry: () => ({ description: null, active: true, sortOrder: 0 }),
  mediaTask: () => ({
    requestId: null,
    requestItemId: null,
    pieceTypeId: null,
    description: null,
    status: 'TODO',
    urgent: false,
    assigneeId: null,
    dueDate: null,
    channels: [],
    ministryId: null,
    eventId: null,
    position: 0,
    approvalRound: 0,
    collectionId: null,
    publishedAt: null,
    canceledAt: null,
    createdById: null,
    createdByName: null,
  }),
  mediaTaskChecklistItem: () => ({ done: false, sortOrder: 0, doneById: null, doneAt: null }),
  mediaDeliverable: () => ({
    notes: null,
    createdById: null,
    createdByName: null,
    sentForApprovalAt: null,
    finalDecision: null,
    decidedAt: null,
    withdrawnAt: null,
  }),
  mediaDeliverableFile: () => ({ label: null, sortOrder: 0 }),
  mediaApprovalStep: () => ({
    approverUserId: null,
    approverEmail: null,
    approverPhone: null,
    tokenHash: null,
    tokenEnc: null,
    status: 'WAITING',
    decision: null,
    decisionNote: null,
    dueAt: null,
    openedAt: null,
    decidedAt: null,
    decidedById: null,
    decidedByName: null,
    decidedOnBehalf: false,
    skipReason: null,
    remindedAt: null,
  }),
  mediaAnnotation: () => ({ stepId: null, authorId: null, posX: null, posY: null, timeSeconds: null, resolvedAt: null }),
  mediaCollection: () => ({ parentId: null, refId: null, coverAssetId: null, sortOrder: 0, createdById: null }),
  mediaTaskEvent: () => ({ fromStatus: null, toStatus: null, meta: null, actorId: null, actorName: null }),
  mediaRule: () => ({
    triggerParams: {},
    conditions: {},
    active: true,
    sortOrder: 0,
    disabledReason: null,
    createdById: null,
    createdByName: null,
  }),
  mediaRuleRun: () => ({ detail: null }),
  mediaJob: () => ({ status: 'QUEUED', attempts: 0, assetId: null, error: null, finishedAt: null }),
};

/** Chaves únicas (`@unique` e `@@unique`): repetir dá P2002, como no banco. */
const UNIQUE: Partial<Record<Model, string[][]>> = {
  adminUser: [['email']],
  mediaPieceType: [['tenantId', 'name']],
  mediaWorkflowSettings: [['tenantId']],
  mediaRequest: [['tenantId', 'number'], ['trackingTokenHash']],
  mediaRequestAttachment: [['requestId', 'assetId']],
  // `requestItemId` (@unique, anulável) fica de fora: o banco falso trataria dois nulos como repetidos.
  mediaTask: [['tenantId', 'number']],
  mediaDeliverable: [['taskId', 'version']],
  mediaApprovalStep: [['deliverableId', 'stepOrder']],
  mediaRuleRun: [['ruleId', 'dedupeKey']],
};

type FieldInfo = {
  kind: string;
  type: string;
  isList: boolean;
  relationName?: string | null;
  relationFromFields?: readonly string[];
  relationToFields?: readonly string[];
};

/** Campos de cada model e as chaves compostas (`tenantId_name`), lidos do schema do Prisma. */
const SCHEMA = new Map(
  Prisma.dmmf.datamodel.models.map((m) => [
    m.name,
    {
      fields: new Map<string, FieldInfo>(
        m.fields.map((f) => [
          f.name,
          {
            kind: f.kind,
            type: f.type,
            isList: f.isList,
            relationName: f.relationName,
            relationFromFields: f.relationFromFields,
            relationToFields: f.relationToFields,
          },
        ]),
      ),
      compound: new Map<string, readonly string[]>(
        [...m.uniqueIndexes, ...(m.primaryKey ? [m.primaryKey] : [])].map((u) => [u.name ?? u.fields.join('_'), u.fields]),
      ),
    },
  ]),
);

/** `mediaPieceType` → `MediaPieceType`. */
const schemaName = (model: Model) => model[0].toUpperCase() + model.slice(1);
for (const m of MODELS) if (!SCHEMA.has(schemaName(m))) throw new Error(`fakeDb: o schema não tem o model de "${m}"`);

/** Campo do schema; nome que o model não tem (erro de digitação, relação inventada) lança erro. */
function fieldOf(model: string, key: string, where: string): FieldInfo {
  const field = SCHEMA.get(model)?.fields.get(key);
  if (!field) throw new Error(`fakeDb: ${model} não tem o campo "${key}" (em ${where})`);
  return field;
}

export type Write = { model: Model; op: string; args: unknown };

const defined = (data: Row): Row => Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));

/** O model tem o campo? (`MediaRequestItem` não tem datas; `MediaRequestAttachment` nem `id`.) */
const hasField = (model: Model, field: string) => SCHEMA.get(schemaName(model))!.fields.has(field);

/** Linha completa: `id`, padrões do model e `createdAt`/`updatedAt` em `NOW` (os que o model tem); `data` vence. */
export function newRow(model: Model, data: Row): Row {
  return {
    ...(hasField(model, 'id') ? { id: randomUUID() } : {}),
    ...DEFAULTS[model]?.(),
    ...(hasField(model, 'createdAt') ? { createdAt: new Date(NOW) } : {}),
    ...(hasField(model, 'updatedAt') ? { updatedAt: new Date(NOW) } : {}),
    ...defined(data),
  };
}

const unsupported = (what: string) =>
  new Error(`fakeDb: "${what}" ainda não existe; acrescente em media/settings/testing.ts`);

const isObject = (v: unknown): v is Row =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);

/** Lista ou objeto literal (não `Date`, `Decimal`, `Buffer`…). */
const isPlainValue = (v: unknown) =>
  Array.isArray(v) ||
  (typeof v === 'object' && v !== null && [Object.prototype, null].includes(Object.getPrototypeOf(v)));

const same = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;

/** Filtros de campo já implementados. */
const SCALAR_FILTERS = ['equals', 'in', 'not', 'mode', 'lt', 'gte', 'contains'];

/** Filtros de relação lista já implementados. */
const LIST_FILTERS = ['some', 'none'] as const;

/**
 * Confere o `where` contra o schema antes de olhar as linhas (tabela vazia também acusa): campo que
 * o model não tem, chave composta inexistente e filtro ainda não implementado lançam erro.
 */
function checkWhere(where: Row | undefined, model: string): void {
  for (const [key, cond] of Object.entries(where ?? {})) {
    if (cond === undefined) continue;
    if (['AND', 'OR', 'NOT'].includes(key)) {
      for (const w of [cond].flat() as Row[]) checkWhere(w, model);
      continue;
    }
    if (SCHEMA.get(model)?.compound.has(key) && isObject(cond)) {
      checkWhere(cond, model);
      continue;
    }
    const field = fieldOf(model, key, 'where');
    if (!isObject(cond)) {
      if (field.kind === 'object') throw unsupported(`where.${key}`);
    } else if (field.kind !== 'object') {
      const other = Object.keys(cond).find((k) => !SCALAR_FILTERS.includes(k));
      if (other) throw unsupported(`where.${key}.${other}`);
      if (isObject(cond.not)) checkWhere({ [key]: cond.not }, model);
    } else if (field.isList) {
      const other = Object.keys(cond).find((k) => k !== 'some' && k !== 'none');
      const ops = LIST_FILTERS.filter((k) => k in cond);
      if (other || ops.length === 0 || ops.some((k) => !isObject(cond[k]))) {
        throw unsupported(`where.${key}.${other ?? 'some'}`);
      }
      for (const k of ops) checkWhere(cond[k], field.type);
    } else {
      const op = ['is', 'isNot'].find((k) => k in cond);
      if (op) throw unsupported(`where.${key}.${op}`);
      checkWhere(cond, field.type);
    }
  }
}

/**
 * Linhas do outro lado de uma relação lista (`MediaAsset.requestAttachments`) que a linha não traz,
 * lidas da tabela do model no banco falso, pela chave estrangeira do schema.
 */
type Related = (model: string, key: string, row: Row) => Row[];

/** Nome do delegate de um model do schema (`MediaRequestAttachment` → `mediaRequestAttachment`). */
const delegateName = (schemaModel: string) => schemaModel[0].toLowerCase() + schemaModel.slice(1);

function relatedRows(tables: Record<Model, Row[]>): Related {
  return (model, key, row) => {
    const field = fieldOf(model, key, 'where');
    const side = [...(SCHEMA.get(field.type)?.fields.values() ?? [])].find(
      (f) => f.relationName === field.relationName && (f.relationFromFields?.length ?? 0) > 0,
    );
    const target = delegateName(field.type) as Model;
    if (!side || !(MODELS as readonly string[]).includes(target)) {
      throw new Error(
        `fakeDb: a linha não tem os dados da relação "${key}"; monte-os na linha do teste ou acrescente "${target}" em MODELS`,
      );
    }
    const from = side.relationFromFields ?? [];
    const to = side.relationToFields ?? [];
    return tables[target].filter((other) => from.every((f, i) => same(other[f], row[to[i]])));
  };
}

/**
 * `where` do Prisma sobre uma linha de `model` (nome do schema): igualdade, `AND`/`OR`/`NOT`,
 * `equals`/`in`/`not` (com `mode`), `lt`/`gte`, chave composta (`tenantId_name: {…}`), relação 1:1
 * e `some`/`none`. Lança erro no que o banco falso não entende e na relação cujos dados a linha não
 * traz (dentro do `fakeDb`, a relação lista sem dados na linha é lida da tabela do outro model).
 */
export function matches(row: Row, where: Row | undefined, model: string): boolean {
  checkWhere(where, model);
  return evaluate(row, where, model);
}

function evaluate(row: Row, where: Row | undefined, model: string, related?: Related): boolean {
  return Object.entries(where ?? {}).every(([key, cond]) => {
    if (cond === undefined) return true;
    if (key === 'AND') return [cond].flat().every((w: Row) => evaluate(row, w, model, related));
    if (key === 'OR') return (cond as Row[]).some((w) => evaluate(row, w, model, related));
    if (key === 'NOT') return ![cond].flat().some((w: Row) => evaluate(row, w, model, related));
    if (SCHEMA.get(model)?.compound.has(key) && isObject(cond)) return evaluate(row, cond, model, related);
    const field = fieldOf(model, key, 'where');
    if (field.kind !== 'object') return isObject(cond) ? matchScalar(row[key], cond) : same(row[key], cond);
    if (field.isList && !(key in row) && related) {
      return matchList(related(model, key, row), cond, field.type, related);
    }
    if (!(key in row)) {
      throw new Error(`fakeDb: a linha não tem os dados da relação "${key}"; monte-os na linha do teste`);
    }
    const value: unknown = row[key];
    if (field.isList) return Array.isArray(value) && matchList(value, cond, field.type, related);
    return isObject(value) && evaluate(value, cond, field.type, related);
  });
}

/** `some`: ao menos uma linha casa; `none`: nenhuma casa (lista vazia passa). */
function matchList(items: Row[], cond: Row, model: string, related?: Related): boolean {
  if ('some' in cond && !items.some((item) => evaluate(item, cond.some, model, related))) return false;
  if ('none' in cond && items.some((item) => evaluate(item, cond.none, model, related))) return false;
  return true;
}

function matchScalar(value: unknown, filter: Row): boolean {
  const fold = (v: unknown) => (filter.mode === 'insensitive' && typeof v === 'string' ? v.toLowerCase() : v);
  const order = (v: unknown) => (v instanceof Date ? v.getTime() : v) as number;
  if ('equals' in filter && !same(fold(value), fold(filter.equals))) return false;
  if ('in' in filter && !(filter.in as unknown[]).some((v) => same(fold(value), fold(v)))) return false;
  if ('not' in filter && (isObject(filter.not) ? matchScalar(value, filter.not) : same(value, filter.not))) return false;
  // `lt`/`gte` como no SQL: valor nulo não casa.
  // `contains` só em texto, como o `LIKE '%…%'` (com `mode: 'insensitive'`, sem olhar maiúsculas).
  const text = fold(value);
  const needle = fold(filter.contains);
  if ('contains' in filter && !(typeof text === 'string' && typeof needle === 'string' && text.includes(needle))) return false;
  if ('lt' in filter && !(value != null && order(value) < order(filter.lt))) return false;
  if ('gte' in filter && !(value != null && order(value) >= order(filter.gte))) return false;
  return true;
}

type OrderBy = Row | Row[] | undefined;

/** Como o Postgres: nulos por último em `asc` e primeiro em `desc`; empate mantém a ordem de inserção. */
function sortRows(rows: Row[], orderBy: OrderBy, model: string): Row[] {
  const keys = [orderBy ?? []].flat().flatMap((o: Row) => Object.entries(o));
  for (const [field, dir] of keys) {
    if (fieldOf(model, field, 'orderBy').kind === 'object' || (dir !== 'asc' && dir !== 'desc')) {
      throw unsupported(`orderBy.${field}`);
    }
  }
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
function project(row: Row, select: Row | undefined, model: string): Row {
  if (!select) return { ...row };
  return Object.fromEntries(
    Object.entries(select)
      .filter(([, on]) => on)
      .map(([field, on]) => {
        if (on !== true || fieldOf(model, field, 'select').kind === 'object') throw unsupported(`select.${field}`);
        return [field, row[field]];
      }),
  );
}

/**
 * `include` de relações: a linha tem de trazer os dados da relação (o spec os monta na linha, como
 * no `where`); sem eles lança erro. Combinar com `select` também lança.
 */
function withInclude(row: Row, args: { include?: Row; select?: Row }, model: string): Row {
  if (!args.include) return row;
  if (args.select) throw unsupported(`${model}: select e include juntos`);
  for (const [key, on] of Object.entries(args.include)) {
    if (!on) continue;
    if (fieldOf(model, key, 'include').kind !== 'object') throw unsupported(`include.${key}`);
    if (!(key in row)) throw new Error(`fakeDb: a linha não tem os dados da relação "${key}"; monte-os na linha do teste`);
  }
  return row;
}

const prismaError = (code: 'P2002' | 'P2025', message: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError(`fakeDb: ${message}`, { code, clientVersion: 'fake', meta });

type FindArgs = { where?: Row; orderBy?: OrderBy; select?: Row; take?: number; skip?: number; include?: Row };

/** Argumentos que cada método entende; outro (`distinct`, `cursor`, `_count`…) lança erro. */
const ARGS: Record<string, string[]> = {
  findMany: ['where', 'orderBy', 'select', 'take', 'skip', 'include'],
  findFirst: ['where', 'orderBy', 'select', 'include'],
  findUnique: ['where', 'select'],
  count: ['where'],
  aggregate: ['where', '_max'],
  create: ['data', 'select'],
  createMany: ['data', 'skipDuplicates'],
  update: ['where', 'data', 'select'],
  updateMany: ['where', 'data'],
  upsert: ['where', 'create', 'update', 'select'],
  delete: ['where'],
  deleteMany: ['where'],
};

/** Delegate de um model sobre `rows`. Toda escrita entra em `writes`. */
function table(model: Model, rows: Row[], writes: Write[], related: Related) {
  const name = schemaName(model);
  const checkArgs = (op: string, args: object) => {
    const other = Object.keys(args).find((k) => !ARGS[op].includes(k));
    if (other) throw unsupported(`${model}.${op}({ ${other} })`);
  };
  /** Só valores de coluna: relação aninhada (`{ create: [...] }`) e operador (`{ increment: 1 }`) lançam erro. */
  const checkData = (data: Row) => {
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) continue;
      const field = fieldOf(name, key, 'data');
      if (field.kind === 'object') throw unsupported(`${model}.data.${key} (relação aninhada)`);
      const fits = field.type === 'Json' || (field.isList && Array.isArray(value));
      if (isPlainValue(value) && !fits) throw unsupported(`${model}.data.${key} = ${JSON.stringify(value)} (operador)`);
    }
  };
  const write = (op: string, args: object) => {
    checkArgs(op, args);
    writes.push({ model, op, args });
  };
  const filter = (where?: Row) => {
    checkWhere(where, name);
    return rows.filter((r) => evaluate(r, where, name, related));
  };
  const findOne = (where: Row) => {
    const [row] = filter(where);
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
    checkData(data);
    const row = newRow(model, data);
    assertUnique(row);
    rows.push(row);
    return row;
  };
  const patch = (row: Row, data: Row) => {
    checkData(data);
    const next = { ...row, ...(hasField(model, 'updatedAt') ? { updatedAt: new Date(NOW) } : {}), ...defined(data) };
    assertUnique(next, row);
    return Object.assign(row, next);
  };

  return {
    /** `skip` e `take` só inteiros de zero em diante (do começo da ordem), como o Prisma sem cursor. */
    async findMany(args: FindArgs = {}) {
      checkArgs('findMany', args);
      for (const [key, n] of [['take', args.take], ['skip', args.skip]] as const) {
        if (n !== undefined && !(Number.isInteger(n) && n >= 0)) throw unsupported(`${key}: ${n}`);
      }
      const sorted = sortRows(filter(args.where), args.orderBy, name);
      const from = args.skip ?? 0;
      const taken = sorted.slice(from, args.take === undefined ? undefined : from + args.take);
      return taken.map((r) => withInclude(project(r, args.select, name), args, name));
    },
    async findFirst(args: FindArgs = {}) {
      checkArgs('findFirst', args);
      const [row] = sortRows(filter(args.where), args.orderBy, name);
      return row ? withInclude(project(row, args.select, name), args, name) : null;
    },
    async findUnique(args: { where: Row; select?: Row }) {
      checkArgs('findUnique', args);
      const [row] = filter(args.where);
      return row ? project(row, args.select, name) : null;
    },
    async count(args: { where?: Row } = {}) {
      checkArgs('count', args);
      return filter(args.where).length;
    },
    /** Só `_max` de campos (`{ campo: true }`); sem linha (ou só nulos), o máximo é `null`, como no banco. */
    async aggregate(args: { where?: Row; _max?: Row }) {
      checkArgs('aggregate', args);
      const found = filter(args.where);
      const max = (field: string) => {
        const values = found.map((r) => r[field]).filter((v) => v !== null && v !== undefined);
        return values.length ? values.reduce((a, b) => (b > a ? b : a)) : null;
      };
      const result: Row = {};
      if (args._max) {
        result._max = Object.fromEntries(
          Object.entries(args._max)
            .filter(([, on]) => on)
            .map(([field, on]) => {
              if (on !== true || fieldOf(name, field, '_max').kind === 'object') throw unsupported(`_max.${field}`);
              return [field, max(field)];
            }),
        );
      }
      return result;
    },
    async create(args: { data: Row; select?: Row }) {
      write('create', args);
      return project(insert(args.data), args.select, name);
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
      return project(patch(findOne(args.where), args.data), args.select, name);
    },
    /** `{ count }` das linhas que casam com o `where`; o filtro de situação é o que faz o 409 do aceite. */
    async updateMany(args: { where?: Row; data: Row }) {
      write('updateMany', args);
      checkData(args.data);
      const found = filter(args.where);
      for (const row of found) patch(row, args.data);
      return { count: found.length };
    },
    async upsert(args: { where: Row; create: Row; update: Row; select?: Row }) {
      write('upsert', args);
      const [row] = filter(args.where);
      return project(row ? patch(row, args.update) : insert(args.create), args.select, name);
    },
    async delete(args: { where: Row }) {
      write('delete', args);
      const row = findOne(args.where);
      rows.splice(rows.indexOf(row), 1);
      return { ...row };
    },
    async deleteMany(args: { where?: Row } = {}) {
      write('deleteMany', args);
      const found = filter(args.where);
      for (const row of found) rows.splice(rows.indexOf(row), 1);
      return { count: found.length };
    },
  };
}

type Table = ReturnType<typeof table>;

/**
 * Banco em memória com a forma do `PrismaClient` que os serviços usam. `rows.<model>` é o próprio
 * armazenamento (o spec pode empurrar e alterar linhas); `writes` lista cada escrita; `locks`
 * guarda a chave de cada `pg_advisory_xact_lock`. `$transaction(fn)` chama `fn(db)` e, se `fn`
 * lançar, desfaz tudo o que mudou dentro dela: linhas (as que já existiam voltam no mesmo objeto),
 * `writes`, `locks` e as listas de fora registradas com `track` (a `audit` do `world`).
 */
export function fakeDb() {
  const rows = Object.fromEntries(MODELS.map((m) => [m, [] as Row[]])) as Record<Model, Row[]>;
  const writes: Write[] = [];
  const locks: string[] = [];
  const tracked: unknown[][] = [];
  const related = relatedRows(rows);
  const delegates = Object.fromEntries(MODELS.map((m) => [m, table(m, rows[m], writes, related)]));
  const tables = delegates as Record<Model, Table>;
  const db = {
    ...tables,
    rows,
    writes,
    locks,
    /** `` tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))` ``: guarda `key`. */
    async $executeRaw(_sql: TemplateStringsArray, ...values: unknown[]): Promise<number> {
      locks.push(String(values[0]));
      return 0;
    },
    /** Lista de fora que volta junto quando a transação falha (ex.: a auditoria gravada com `tx`). */
    track(list: unknown[]): void {
      tracked.push(list);
    },
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      if (typeof fn !== 'function') throw unsupported('$transaction([...])');
      const saved = MODELS.map((m) => [m, rows[m].map((row) => [row, structuredClone(row)] as const)] as const);
      const lengths = [writes, locks, ...tracked].map((list) => [list, list.length] as const);
      try {
        return await fn(db);
      } catch (e) {
        for (const [m, kept] of saved) {
          const restored = kept.map(([row, copy]) => {
            for (const key of Object.keys(row)) delete row[key];
            return Object.assign(row, copy);
          });
          rows[m].splice(0, rows[m].length, ...restored);
        }
        for (const [list, length] of lengths) list.length = length;
        throw e;
      }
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

/** `PrivateStorageService` falso: configurado; guarda em `deleted` cada chave apagada. */
function fakeStorage() {
  const deleted: string[] = [];
  return {
    deleted,
    isConfigured: () => true,
    async deletePrivateObject(key: string): Promise<void> {
      deleted.push(key);
    },
  };
}

/** Só a chave de teste: sem `ADMIN_WEB_BASE_URL`, os links saem em `http://localhost:5173`. */
function fakeConfig(values: Record<string, string> = { ENCRYPTION_KEY: TEST_ENCRYPTION_KEY }): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

/** Ids fixos dos seis tipos padrão da "Igreja Teste", na ordem de `DEFAULT_PIECE_TYPES` (0 = Arte para redes, 1 = Story). */
export const PIECE_TYPE_IDS = [1, 2, 3, 4, 5, 6].map((n) => `a0000000-0000-4000-8000-00000000000${n}`);

/** "Igreja Teste" pronta: os seis tipos padrão e o fluxo avisando a coordenação. Não conta em `writes`. */
function seedChurch(db: FakeDb): void {
  db.rows.mediaPieceType.push(
    ...defaultPieceTypesData(TENANT.id).map((d, i) => newRow('mediaPieceType', { ...d, id: PIECE_TYPE_IDS[i] })),
  );
  db.rows.mediaWorkflowSettings.push(
    newRow('mediaWorkflowSettings', { tenantId: TENANT.id, notifyEmails: ['coord@exemplo.org'] }),
  );
  db.rows.tenant.push(newRow('tenant', { ...TENANT }), newRow('tenant', { ...OTHER_TENANT }));
}

// ---------- dados de exemplo dos pedidos (Task 4) ----------

/** Lote do `formToken` dos specs. */
export const BATCH = '33333333-3333-4333-8333-333333333333';
/** Id de um anexo qualquer. */
export const ASSET_X = '44444444-4444-4444-8444-444444444444';

/** Uma peça de "Arte para redes". */
export const ITEM: RequestItemDto = { pieceTypeId: PIECE_TYPE_IDS[0], quantity: 1 };

/** Pedido no prazo no relógio `NOW`: Arte para redes (7 dias) e Story (5), para 30/12/2026. */
export const BODY: RequestBodyDto = {
  requester: { name: 'Fulano de Teste', phone: '27999990000' },
  ministryOther: 'Jovens',
  title: 'Retiro de jovens',
  objective: 'Levar os jovens a se inscreverem',
  channels: ['INSTAGRAM', 'WHATSAPP'],
  dueDate: '2026-12-30',
  items: [ITEM, { pieceTypeId: PIECE_TYPE_IDS[1], quantity: 1 }],
};

/** `BODY` como o formulário público envia (`SubmitBriefingDto`). */
export const VALID = { ...BODY, formToken: 'token-do-formulario' };

let sampleCrypto: CryptoService | undefined;

/**
 * Pedido já gravado da "Igreja Teste": aberto, de outro telefone (`27988880000`). `token` é o do
 * link (hash e cifrado como o serviço grava), para o spec abrir o acompanhamento.
 */
export function savedRequest(fields: Row = {}, token: string = newTrackingToken().token): Row {
  sampleCrypto ??= new CryptoService(fakeConfig());
  return newRow('mediaRequest', {
    tenantId: TENANT.id,
    number: 1,
    origin: 'PUBLIC_FORM',
    requesterName: 'Fulano de Teste',
    requesterPhone: '27988880000',
    title: 'Pedido de teste',
    objective: 'Divulgar o culto de jovens',
    dueDate: new Date('2026-12-30T00:00:00.000Z'),
    trackingTokenHash: hashTrackingToken(token),
    trackingTokenEnc: sampleCrypto.encrypt(token),
    ...fields,
  });
}

/** Anexo do formulário já enviado: da "Igreja Teste", origem `REQUEST`, do lote `BATCH`, fora do acervo. */
export function asset(fields: Row = {}): Row {
  const id: string = fields.id ?? randomUUID();
  return newRow('mediaAsset', {
    id,
    tenantId: TENANT.id,
    kind: 'PHOTO',
    status: 'ACTIVE',
    source: 'REQUEST',
    inLibrary: false,
    title: 'referencia.jpg',
    originalName: 'referencia.jpg',
    contentType: 'image/jpeg',
    sizeBytes: BigInt(1024),
    storageKey: `tenants/${TENANT.id}/media/${id}/original.jpg`,
    uploadBatchId: BATCH,
    ...fields,
  });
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
  db.track(audit); // como a auditoria real gravada com `tx`: transação que falha não deixa registro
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
  // Task 4: avisos e criação do pedido.
  const notifier = new MediaRequestNotifier(mailer, links, workflow);
  // Task 7: o `MediaAssetsService` real assina URLs no storage; aqui só o id e o título do arquivo.
  const assets = {
    async toDtoMany(rows: MediaAssetRow[]) {
      return rows.map((a) => ({ id: a.id, title: a.title }));
    },
  } as unknown as MediaAssetsService;
  const requests = new MediaRequestsService(prisma, auditService, crypto, links, pieceTypes, notifier, assets);
  // Task 5: formulário público e limpeza dos anexos soltos.
  const storage = fakeStorage();
  const briefing = new PublicBriefingService(
    prisma,
    tokens,
    workflow,
    pieceTypes,
    requests,
    uploads as unknown as MediaUploadService,
  );
  const cleanup = new RequestAttachmentsCleanup(
    prisma,
    storage as unknown as PrivateStorageService,
    new MediaRoutineRegistry(),
  );
  // Task 6: acompanhamento pelo link.
  const tracking = new RequestTrackingService(
    prisma,
    auditService,
    links,
    notifier,
    new ApprovalLinksService(prisma, crypto, links),
  );
  // Task 8: aceite do pedido.
  // Etapa 9: o registrador avisa as regras; aqui só guarda o que chegou.
  const ruleEvents: TaskEventInput[] = [];
  const history = new MediaTaskHistoryService({
    onTaskEvent: async (event: TaskEventInput) => void ruleEvents.push(event),
  } as unknown as MediaRulesService);
  const taskNotifications = new TaskNotificationsService(prisma, mailer, config, workflow, team);
  const accept = new MediaRequestAcceptService(prisma, auditService, requests, team, history, notifier, taskNotifications);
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
    notifier,
    assets,
    requests,
    storage,
    briefing,
    cleanup,
    tracking,
    history,
    ruleEvents,
    accept,
  };
}

export type World = ReturnType<typeof world>;

// ---------- dados de exemplo do acompanhamento (Task 6) ----------

/** Coordenação da "Igreja Teste" (Task 7): `MEDIA_ADMIN` `EDIT`; `seedRequest` cria o cadastro "Coordenadora de Teste". */
const COORD_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
export const COORD = member({ MEDIA_ADMIN: 'EDIT' }, TENANT.id, COORD_ID);

/** Id e token do link do pedido 37 da "Igreja Teste" (`seedRequest`). */
export const REQUEST_ID = '77777777-7777-4777-8777-777777777777';
export const TOKEN = Buffer.alloc(32, 7).toString('base64url');
const ITEM_IDS = ['88888888-8888-4888-8888-888888888881', '88888888-8888-4888-8888-888888888882'];
/** As duas peças do pedido 37: Arte para redes e Story. */
export const [ITEM_A, ITEM_B] = ITEM_IDS;

let seeded: World | undefined;

/**
 * Pedido 37 (`REQUEST_ID`, link `TOKEN`) em `RECEIVED`, com duas peças (Arte para redes e Story), uma
 * mensagem da equipe e o solicitante `fulano@exemplo.org` (telefone `27999990000`). Guarda `w` para
 * `setStatus` e `seedAcceptedWithTask`.
 */
export function seedRequest(w: World): void {
  seeded = w;
  w.db.rows.adminUser.push(adminUserRow({ id: COORD_ID, name: 'Coordenadora de Teste' }));
  w.db.rows.mediaRequest.push(
    savedRequest(
      { id: REQUEST_ID, number: 37, requesterPhone: '27999990000', requesterEmail: 'fulano@exemplo.org', title: 'Retiro de jovens' },
      TOKEN,
    ),
  );
  w.db.rows.mediaRequestItem.push(
    ...['Arte para redes', 'Story'].map((pieceTypeName, n) =>
      newRow('mediaRequestItem', {
        id: ITEM_IDS[n],
        tenantId: TENANT.id,
        requestId: REQUEST_ID,
        pieceTypeId: PIECE_TYPE_IDS[n],
        pieceTypeName,
      }),
    ),
  );
  w.db.rows.mediaRequestMessage.push(
    newRow('mediaRequestMessage', {
      tenantId: TENANT.id,
      requestId: REQUEST_ID,
      author: 'TEAM',
      authorId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      authorName: 'Equipe de mídia',
      body: 'Recebemos o seu pedido.',
    }),
  );
}

function world6(): World {
  if (!seeded) throw new Error('chame seedRequest(w) antes');
  return seeded;
}

/** Muda a linha do pedido 37 (`over` vence). */
export function setStatus(status: string, over: Row = {}): void {
  Object.assign(world6().db.rows.mediaRequest.find((r) => r.id === REQUEST_ID)!, { status, ...over });
}

/**
 * Pedido aceito (triado em `NOW`) e a demanda da primeira peça. `assigneeEmail` só existe para o
 * teste provar que o e-mail do responsável não sai (a coluna real é `assigneeId`).
 */
export function seedAcceptedWithTask(task: { number: number; assigneeEmail?: string; dueDate?: string }): void {
  setStatus('ACCEPTED', { triagedAt: new Date(NOW) });
  world6().db.rows.mediaTask.push(
    newRow('mediaTask', {
      tenantId: TENANT.id,
      number: task.number,
      requestId: REQUEST_ID,
      requestItemId: ITEM_IDS[0],
      title: 'Arte · Retiro de jovens',
      status: 'TODO',
      assigneeId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      assigneeEmail: task.assigneeEmail ?? null,
      dueDate: task.dueDate ? new Date(`${task.dueDate}T00:00:00.000Z`) : null,
    }),
  );
}

// ---------- dados de exemplo do aceite (Task 8) ----------

export const MINISTRY = 'a1111111-1111-4111-8111-111111111111';
export const EVENT = 'a2222222-2222-4222-8222-222222222222';
/** Da equipe de mídia (`MEDIA`); `OUTSIDER` é usuário sem mídia. */
export const ANA = 'a3333333-3333-4333-8333-333333333333';
export const OUTSIDER = 'a4444444-4444-4444-8444-444444444444';

/**
 * `seedRequest` mais o cenário do aceite: o pedido 37 ("Retiro de teste") é urgente, com canais
 * `INSTAGRAM` e `WHATSAPP`, `MINISTRY` e `EVENT`; a Story é pedida em quantidade 3 e o tipo dela tem
 * checklist; a igreja já tem a demanda 111 em `TODO` na posição 3.000.
 */
export function seedAcceptScenario(w: World): void {
  seedRequest(w);
  Object.assign(w.db.rows.mediaRequest.find((r) => r.id === REQUEST_ID)!, {
    title: 'Retiro de teste',
    urgent: true,
    channels: ['INSTAGRAM', 'WHATSAPP'],
    ministryId: MINISTRY,
    eventId: EVENT,
    dueDate: new Date('2026-12-30T00:00:00.000Z'),
  });
  Object.assign(w.db.rows.mediaRequestItem.find((i) => i.id === ITEM_B)!, { quantity: 3 });
  Object.assign(w.db.rows.mediaPieceType.find((t) => t.id === PIECE_TYPE_IDS[1])!, {
    defaultChecklist: ['Revisar texto', 'Exportar'],
  });
  w.db.rows.adminUser.push(
    adminUserRow({ id: ANA, name: 'Ana de Teste', modules: ['MEDIA'] }),
    adminUserRow({ id: OUTSIDER, name: 'Fulano Sem Mídia' }),
  );
  w.db.rows.mediaTask.push(
    newRow('mediaTask', { tenantId: TENANT.id, number: 111, title: 'Demanda antiga', status: 'TODO', position: 3000 }),
  );
}
