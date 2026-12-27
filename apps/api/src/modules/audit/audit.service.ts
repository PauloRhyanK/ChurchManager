import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { type Paged, pageArgs, toPaged } from '../../common/pagination';
import { PrismaService } from '../../prisma/prisma.service';

/** Ações já combinadas. Outras entram como texto (até 32 caracteres), sempre em maiúsculas. */
export const AUDIT_ACTIONS = [
  'CREATE',
  'UPDATE',
  'DELETE',
  'ARCHIVE',
  'RESTORE',
  'APPROVE',
  'CLOSE',
  'REOPEN',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number] | (string & {});

/** Quem fez a alteração. `null`/ausente = sistema (webhook, rotina). */
export interface AuditActor {
  /** `AuthUser.userId`. */
  id?: string | null;
  /** Nome a registrar. Se faltar e houver `id`, o serviço busca o nome (ou o e-mail) do usuário. */
  name?: string | null;
}

export interface AuditRecordInput {
  tenantId: string;
  actor?: AuditActor | null;
  /** Módulo de origem em minúsculas, até 32 caracteres: `members`, `ledger`, `schedules`, `cells`… */
  module: string;
  /** Nome do model afetado, até 64 caracteres (ex.: `Member`, `LedgerEntry`). */
  entityType: string;
  entityId: string;
  action: AuditAction;
  /** Estado antes e depois. Qualquer valor serializável; datas viram ISO, `bigint` e `Decimal` viram texto. */
  before?: unknown;
  after?: unknown;
  /** Contexto extra (motivo, origem, campos alterados…). */
  meta?: unknown;
}

export interface AuditListInput {
  tenantId: string;
  module?: string;
  entityType?: string;
  entityId?: string;
  /** Trecho do nome de quem fez a alteração. */
  q?: string;
  /** Só registros com este valor numa chave de `meta`. */
  meta?: { key: string; equals: string };
  page?: number;
  limit?: number;
}

export interface AuditLogItem {
  id: string;
  module: string;
  entityType: string;
  entityId: string;
  action: string;
  actorUserId: string | null;
  actorName: string | null;
  before: Prisma.JsonValue | null;
  after: Prisma.JsonValue | null;
  meta: Prisma.JsonValue | null;
  createdAt: Date;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ITEM_SELECT = {
  id: true,
  module: true,
  entityType: true,
  entityId: true,
  action: true,
  actorUserId: true,
  actorName: true,
  before: true,
  after: true,
  meta: true,
  createdAt: true,
} satisfies Prisma.AuditLogSelect;

/** Converte para JSON puro. `undefined` e `null` ficam como coluna nula. */
function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  const text = JSON.stringify(value, (_key, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
  if (text === undefined) return undefined;
  const parsed: unknown = JSON.parse(text);
  return parsed === null ? undefined : (parsed as Prisma.InputJsonValue);
}

/**
 * Trilha de auditoria dos módulos de gestão. Global: basta injetar `AuditService`.
 * Em alteração que precisa de rastro garantido, passe o cliente da transação para gravar junto.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Grava um registro. Com `tx`, entra na mesma transação da alteração (falhou um, desfaz os dois).
   * Não coloque em `before`/`after`/`meta` segredo nem dado que não deva ficar guardado (senha, vetor facial).
   */
  async record(input: AuditRecordInput, tx?: Prisma.TransactionClient): Promise<void> {
    const db = tx ?? this.prisma;
    const rawActorId = input.actor?.id ?? null;
    const actorUserId = rawActorId && UUID_RE.test(rawActorId) ? rawActorId : null;
    let actorName = input.actor?.name?.trim() || null;
    if (!actorName && actorUserId) {
      const user = await db.adminUser.findUnique({
        where: { id: actorUserId },
        select: { name: true, email: true },
      });
      actorName = user?.name?.trim() || user?.email || null;
    }

    await db.auditLog.create({
      data: {
        tenantId: input.tenantId,
        actorUserId,
        actorName: actorName ? actorName.slice(0, 255) : null,
        module: input.module.slice(0, 32),
        entityType: input.entityType.slice(0, 64),
        entityId: String(input.entityId).slice(0, 64),
        action: String(input.action).toUpperCase().slice(0, 32),
        before: toJson(input.before),
        after: toJson(input.after),
        meta: toJson(input.meta),
      },
    });
  }

  /** Lista do mais recente para o mais antigo, sempre dentro do tenant. */
  async list(input: AuditListInput): Promise<Paged<AuditLogItem>> {
    const where: Prisma.AuditLogWhereInput = {
      tenantId: input.tenantId,
      ...(input.module ? { module: input.module } : {}),
      ...(input.entityType ? { entityType: input.entityType } : {}),
      ...(input.entityId ? { entityId: input.entityId } : {}),
      ...(input.meta ? { meta: { path: [input.meta.key], equals: input.meta.equals } } : {}),
      ...(input.q ? { actorName: { contains: input.q, mode: 'insensitive' } } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: ITEM_SELECT,
        ...pageArgs(input),
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return toPaged(items, total, input);
  }
}
