/**
 * Banco em memória dos specs da Área do membro. Só teste: nada aqui é registrado no módulo.
 * Campos, padrões e relações saem do schema do Prisma. Filtro ou argumento que ele não conhece lança
 * erro, para nenhum teste passar por engano. Só dado fictício (`@exemplo.org`).
 */
import { randomUUID } from 'node:crypto';
import { Prisma, type Tenant } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { AuditRecordInput, AuditService } from '../../audit/audit.service';
import type { EmailMessage, Mailer } from '../../mail/mailer';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export const TENANT = { id: '11111111-1111-4111-8111-111111111111', slug: 'igreja-teste', name: 'Igreja Teste' } as Tenant;
export const OTHER_TENANT = { id: '22222222-2222-4222-8222-222222222222', slug: 'outra-igreja', name: 'Outra Igreja' } as Tenant;
export const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const USER2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const ADMIN = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' };
export const SECRET = 'segredo-so-de-teste';
/** CPFs gerados, com dígitos verificadores certos. */
export const CPF = '52998224725';
export const CPF2 = '11144477735';
export const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

const MODELS = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name[0].toLowerCase() + m.name.slice(1), m]));
const delegateOf = (type: string) => type[0].toLowerCase() + type.slice(1);

/** Únicos que importam aqui, com a condição dos índices parciais da migration. */
const UNIQUE: Record<string, { fields: string[]; when?: (r: Row) => boolean }[]> = {
  member: [{ fields: ['tenantId', 'cpf'] }, { fields: ['tenantId', 'legacyUserId'] }],
  memberSiteLinkRequest: [{ fields: ['tenantId', 'siteUserId'], when: (r) => r.status === 'PENDING' }],
  memberChangeRequest: [{ fields: ['memberId', 'field'], when: (r) => r.status === 'PENDING' }],
};

const comparable = (v: unknown) => (v instanceof Date ? v.getTime() : v);

/** ILIKE do Postgres: `_` e `%` são curingas e `\` escapa. É o que o Prisma usa em `mode: 'insensitive'`. */
function ilike(value: string, pattern: string): boolean {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\' && i + 1 < pattern.length) re += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    else re += c === '_' ? '.' : c === '%' ? '.*' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 'is').test(value);
}

const OPS = new Set(['equals', 'not', 'in', 'notIn', 'gte', 'gt', 'lte', 'lt', 'contains', 'mode', 'path']);

function matchScalar(value: unknown, cond: unknown): boolean {
  if (cond === undefined) return true;
  if (cond === null || typeof cond !== 'object' || cond instanceof Date) return comparable(value ?? null) === comparable(cond);
  const c = cond as Row;
  for (const k of Object.keys(c)) if (!OPS.has(k)) throw new Error(`banco falso: operador "${k}" não existe`);
  if (c.path) return matchScalar((value as Row | null)?.[c.path[0]], { equals: c.equals });
  if (c.mode === 'insensitive') {
    if (c.contains !== undefined) return typeof value === 'string' && value.toLowerCase().includes(String(c.contains).toLowerCase());
    return typeof value === 'string' && ilike(value, String(c.equals));
  }
  const v = comparable(value ?? null) as never;
  if ('equals' in c && v !== comparable(c.equals)) return false;
  if ('not' in c && matchScalar(value, c.not)) return false;
  if ('in' in c && !(c.in as unknown[]).map(comparable).includes(v)) return false;
  if ('notIn' in c && (c.notIn as unknown[]).map(comparable).includes(v)) return false;
  for (const [op, ok] of [
    ['gte', (a: number, b: number) => a >= b],
    ['gt', (a: number, b: number) => a > b],
    ['lte', (a: number, b: number) => a <= b],
    ['lt', (a: number, b: number) => a < b],
  ] as const)
    if (op in c && (v === null || !ok(v as number, comparable(c[op]) as number))) return false;
  return true;
}

export function fakeDb() {
  const tables = new Map<string, Row[]>();
  const rowsOf = (m: string) => {
    if (!MODELS.has(m)) throw new Error(`banco falso: o schema não tem "${m}"`);
    if (!tables.has(m)) tables.set(m, []);
    return tables.get(m)!;
  };
  /** SQL cru recebido (travas), em ordem. */
  const sql: string[] = [];

  const relation = (model: string, key: string, row: Row): Row[] | Row | null => {
    const f = MODELS.get(model)!.fields.find((x) => x.name === key)!;
    const target = delegateOf(f.type);
    if (f.relationFromFields?.length) {
      return rowsOf(target).find((t) => f.relationFromFields!.every((from, i) => row[from] && t[f.relationToFields![i]] === row[from])) ?? null;
    }
    const back = MODELS.get(target)!.fields.find((x) => x.relationName === f.relationName && x.relationFromFields?.length)!;
    const list = rowsOf(target).filter((t) => back.relationFromFields!.every((from, i) => t[from] === row[back.relationToFields![i]]));
    return f.isList ? list : (list[0] ?? null);
  };

  const matches = (model: string, row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([key, cond]) => {
      if (cond === undefined) return true;
      if (key === 'AND') return ([] as Row[]).concat(cond).every((w) => matches(model, row, w));
      if (key === 'OR') return (cond as Row[]).some((w) => matches(model, row, w));
      if (key === 'NOT') return !([] as Row[]).concat(cond).some((w) => matches(model, row, w));
      const compound = MODELS.get(model)!.uniqueFields.find((u) => u.join('_') === key);
      if (compound) return matches(model, row, cond as Row);
      const field = MODELS.get(model)!.fields.find((f) => f.name === key);
      if (!field) throw new Error(`banco falso: ${model} não tem "${key}"`);
      if (field.kind !== 'object') return matchScalar(row[key], cond);
      if (field.isList) throw new Error(`banco falso: filtro por lista "${key}" não existe`);
      const rel = relation(model, key, row) as Row | null;
      return cond === null ? rel === null : !!rel && matches(delegateOf(field.type), rel, cond as Row);
    });

  const project = (model: string, row: Row, args: Row = {}): Row => {
    const out: Row = {};
    const m = MODELS.get(model)!;
    if (args.select) {
      for (const [k, v] of Object.entries(args.select)) if (v) out[k] = expand(model, row, k, v);
      return out;
    }
    for (const f of m.fields) if (f.kind !== 'object') out[f.name] = row[f.name];
    for (const [k, v] of Object.entries(args.include ?? {})) if (v) out[k] = expand(model, row, k, v);
    return out;
  };
  const expand = (model: string, row: Row, key: string, arg: unknown): unknown => {
    const f = MODELS.get(model)!.fields.find((x) => x.name === key);
    if (!f) throw new Error(`banco falso: ${model} não tem "${key}"`);
    if (f.kind !== 'object') return row[key];
    const rel = relation(model, key, row);
    const sub = arg === true ? {} : (arg as Row);
    const t = delegateOf(f.type);
    if (Array.isArray(rel)) return rel.filter((r) => matches(t, r, sub.where)).map((r) => project(t, r, sub));
    return rel ? project(t, rel, sub) : null;
  };

  const checkUnique = (model: string, row: Row) => {
    for (const u of UNIQUE[model] ?? []) {
      if (u.when && !u.when(row)) continue;
      if (u.fields.some((f) => row[f] === null || row[f] === undefined)) continue;
      if (rowsOf(model).some((r) => r !== row && (!u.when || u.when(r)) && u.fields.every((f) => r[f] === row[f])))
        throw new Prisma.PrismaClientKnownRequestError('repetido', { code: 'P2002', clientVersion: 'fake', meta: { target: u.fields } });
    }
  };
  const write = (model: string, row: Row, data: Row) => {
    const before = { ...row };
    for (const [k, v] of Object.entries(data)) {
      if (!MODELS.get(model)!.fields.some((f) => f.name === k)) throw new Error(`banco falso: ${model} não tem "${k}"`);
      if (v !== undefined) row[k] = v;
    }
    try {
      checkUnique(model, row);
    } catch (e) {
      Object.assign(row, before);
      throw e;
    }
  };

  const sorted = (rows: Row[], orderBy: unknown) => {
    const keys = ([] as Row[]).concat((orderBy as Row) ?? []).map((o) => Object.entries(o)[0]);
    return [...rows].sort((a, b) => {
      for (const [k, d] of keys) {
        const [x, y] = [comparable(a[k]), comparable(b[k])] as never[];
        if (x !== y) return (x > y ? 1 : -1) * (d === 'desc' ? -1 : 1);
      }
      return 0;
    });
  };

  let clock = 0;
  const table = (model: string) => {
    const find = (args: Row = {}) => {
      let rows = rowsOf(model).filter((r) => matches(model, r, args.where));
      if (args.orderBy) rows = sorted(rows, args.orderBy);
      rows = rows.slice(args.skip ?? 0, args.take === undefined ? undefined : (args.skip ?? 0) + args.take);
      return rows;
    };
    const one = (args: Row) => {
      const row = find({ where: args.where })[0];
      if (!row) throw new Prisma.PrismaClientKnownRequestError('não achado', { code: 'P2025', clientVersion: 'fake' });
      return row;
    };
    const create = (data: Row) => {
      const row: Row = {};
      for (const f of MODELS.get(model)!.fields) {
        if (f.kind === 'object') continue;
        const def = f.default as unknown;
        row[f.name] =
          def && typeof def === 'object' && 'name' in def
            ? (def as { name: string }).name === 'now'
              ? new Date(Date.now() + clock++ / 1000)
              : randomUUID()
            : (def ?? null);
      }
      for (const [k, v] of Object.entries(data)) if (v !== undefined) row[k] = v;
      checkUnique(model, row);
      rowsOf(model).push(row);
      return row;
    };
    return {
      findMany: async (args: Row = {}) => find(args).map((r) => project(model, r, args)),
      findFirst: async (args: Row = {}) => find({ ...args, take: 1 }).map((r) => project(model, r, args))[0] ?? null,
      findFirstOrThrow: async (args: Row) => project(model, one(args), args),
      findUnique: async (args: Row) => find({ where: args.where }).map((r) => project(model, r, args))[0] ?? null,
      count: async (args: Row = {}) => find({ where: args.where }).length,
      create: async (args: Row) => project(model, create(args.data), args),
      update: async (args: Row) => {
        const row = one(args);
        write(model, row, args.data);
        return project(model, row, args);
      },
      updateMany: async (args: Row) => {
        const rows = find({ where: args.where });
        for (const r of rows) write(model, r, args.data);
        return { count: rows.length };
      },
      delete: async (args: Row) => {
        const row = one(args);
        rowsOf(model).splice(rowsOf(model).indexOf(row), 1);
        return row;
      },
      deleteMany: async (args: Row = {}) => {
        const rows = find({ where: args.where });
        for (const r of rows) rowsOf(model).splice(rowsOf(model).indexOf(r), 1);
        return { count: rows.length };
      },
    };
  };

  /** Fila: uma transação por vez, como as travas fazem no banco; erro desfaz tudo. */
  let queue: Promise<unknown> = Promise.resolve();
  const raw = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    sql.push(strings.join('?') + ' ' + values.join(','));
    return [];
  };
  const db: Row = {
    $executeRaw: raw,
    $queryRaw: raw,
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => {
      const run = queue.then(async () => {
        const snap = [...tables].map(([k, rows]) => [k, rows.map((r) => ({ ref: r, copy: { ...r } }))] as const);
        try {
          return await fn(db);
        } catch (e) {
          for (const k of tables.keys()) tables.set(k, []);
          for (const [k, rows] of snap) tables.set(k, rows.map(({ ref, copy }) => Object.assign(ref, copy)));
          throw e;
        }
      });
      queue = run.catch(() => undefined);
      return run;
    },
  };
  for (const m of MODELS.keys()) db[m] = table(m);
  const add = (model: string, data: Row): Row => {
    const missing = Object.keys(data).filter((k) => !MODELS.get(model)!.fields.some((f) => f.name === k));
    if (missing.length) throw new Error(`banco falso: ${model} não tem ${missing.join(', ')}`);
    const row: Row = {};
    for (const f of MODELS.get(model)!.fields) {
      if (f.kind === 'object') continue;
      const def = f.default as unknown;
      row[f.name] =
        f.name in data
          ? data[f.name]
          : def && typeof def === 'object' && 'name' in def
            ? (def as { name: string }).name === 'now'
              ? new Date()
              : randomUUID()
            : (def ?? null);
    }
    rowsOf(model).push(row);
    return row;
  };
  return { db, prisma: db as unknown as PrismaService, rows: rowsOf, add, sql };
}

export type FakeDb = ReturnType<typeof fakeDb>;

/** Ficha adulta e ativa, com os três dados que a ligação automática compara. */
export function addMember(f: FakeDb, over: Row = {}): Row {
  return f.add('member', {
    tenantId: TENANT.id,
    fullName: 'Ana de Teste',
    cpf: CPF,
    email: 'ana@exemplo.org',
    birthDate: day('1990-05-10'),
    status: 'MEMBER',
    ...over,
  });
}

export function fakeAudit() {
  const records: AuditRecordInput[] = [];
  return { records, audit: { record: async (r: AuditRecordInput) => void records.push(r) } as unknown as AuditService };
}

export function fakeMailer() {
  const sent: EmailMessage[] = [];
  const state = { fail: false };
  const mailer = {
    send: async (m: EmailMessage) => {
      if (state.fail) throw new Error('provedor fora');
      sent.push(m);
    },
  } as unknown as Mailer;
  return { sent, state, mailer };
}

/** Código (`code` ou `state`) e status de um erro do Nest. */
export function errorInfo(e: unknown): { status: number; code?: string; state?: string } {
  const x = e as { getStatus?: () => number; getResponse?: () => unknown };
  if (!x.getStatus) throw e;
  const body = x.getResponse!() as { code?: string; state?: string };
  return { status: x.getStatus(), code: body.code, state: body.state };
}

export async function failure(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (e) {
    return errorInfo(e);
  }
  throw new Error('deveria ter falhado');
}

/** Roda com variáveis de ambiente trocadas e devolve as antigas. */
export async function withEnv<T>(env: Record<string, string | undefined>, run: () => Promise<T> | T): Promise<T> {
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  const set = (e: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(e)) if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  };
  set(env);
  try {
    return await run();
  } finally {
    set(before);
  }
}

export const flush = () => new Promise((r) => setImmediate(r));
