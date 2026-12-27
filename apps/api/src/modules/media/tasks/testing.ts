/**
 * Apoio dos specs do quadro de demandas. Só teste: nada aqui é registrado no `MediaModule`.
 * Usa o banco em memória da etapa 2 (`settings/testing.ts`) e acrescenta o que só o quadro pede:
 * a tabela de comentários, o `groupBy` das contagens e `seen`, com o `where` de cada leitura de
 * demanda em lote. Nada de dado real.
 */
import { AdminUserStatus } from '@prisma/client';
import type { AuthUser } from '../../auth/auth-user';
import { adminUserRow, matches, member, newRow, OTHER_TENANT, type Row, TENANT, world, type WorldOptions } from '../settings/testing';
import type { ApprovalSummaryService } from '../approvals/approval-summary.service';
import { MediaRoutineRegistry } from '../worker/media-routine.registry';
import type { TaskHistoryInput } from './media-task-history.service';
import { TaskActivityService } from './task-activity.service';
import { TaskChecklistService } from './task-checklist.service';
import { TaskDueRoutine } from './task-due-routine';
import { TaskMaterialsService } from './task-materials.service';
import { TaskNotificationsService } from './task-notifications.service';
import { TaskApprovalSummary } from './task-approval-summary';
import { TasksReadService } from './tasks-read.service';
import { TasksService } from './tasks.service';

export const TENANT_A = TENANT.id;
export const TENANT_B = OTHER_TENANT.id;

/** Só `MEDIA` `VIEW`: trabalham nas próprias demandas. */
export const u1 = member({ MEDIA: 'VIEW' }, TENANT_A, 'u1');
export const u2 = member({ MEDIA: 'VIEW' }, TENANT_A, 'u2');
/** Equipe (`MEDIA` `EDIT`) e coordenação (`MEDIA` e `MEDIA_ADMIN` `EDIT`). */
export const ana = member({ MEDIA: 'EDIT' }, TENANT_A, 'ana');
export const coord = member({ MEDIA: 'EDIT', MEDIA_ADMIN: 'EDIT' }, TENANT_A, 'coord');
/** Equipe da outra igreja. */
export const bia = member({ MEDIA: 'EDIT' }, TENANT_B, 'bia');
export const SUSPENDED = 'rui';

export const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

/** `groupBy({ by, where, _count: { _all: true } })` sobre as linhas do banco falso. */
function groupBy(rows: Row[], model: string) {
  return async (args: { by: string[]; where?: Row }) => {
    const groups = new Map<string, Row>();
    for (const row of rows.filter((r) => matches(r, args.where, model))) {
      const key = args.by.map((f) => String(row[f])).join('|');
      const group = groups.get(key) ?? { ...Object.fromEntries(args.by.map((f) => [f, row[f]])), _count: { _all: 0 } };
      group._count._all += 1;
      groups.set(key, group);
    }
    return [...groups.values()];
  };
}

/** `mediaTaskComment`, que o banco falso da etapa 2 não tem. */
function commentTable(rows: Row[]) {
  const filter = (where?: Row) => rows.filter((r) => matches(r, where, 'MediaTaskComment'));
  return {
    groupBy: groupBy(rows, 'MediaTaskComment'),
    count: async (args: { where?: Row }) => filter(args.where).length,
    findFirst: async (args: { where?: Row }) => filter(args.where)[0] ?? null,
    findMany: async (args: { where?: Row; take?: number }) =>
      filter(args.where)
        .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
        .slice(0, args.take),
    create: async (args: { data: Row }) => {
      const row = { id: `c${rows.length + 1}`, createdAt: new Date(), ...args.data };
      rows.push(row);
      return row;
    },
    delete: async (args: { where: Row }) => {
      const [row] = filter(args.where);
      rows.splice(rows.indexOf(row), 1);
      return row;
    },
  };
}

export function taskWorld(opts: WorldOptions = {}) {
  const w = world(opts);
  const { rows } = w.db;
  const comments: Row[] = [];
  /** `where` de cada `findMany` e `count` de demanda. */
  const seen: Row[] = [];
  const { findMany, count } = w.db.mediaTask;
  Object.assign(w.db.mediaTask, {
    findMany: (args: Row) => (seen.push(args.where), findMany(args)),
    count: (args: Row) => (seen.push(args.where), count(args)),
  });
  Object.assign(w.db.mediaTaskChecklistItem, { groupBy: groupBy(rows.mediaTaskChecklistItem, 'MediaTaskChecklistItem') });
  Object.assign(w.db, { mediaTaskComment: commentTable(comments) });

  const user = (u: AuthUser, name: string, over: Row = {}) =>
    adminUserRow({ id: u.userId, tenantId: u.tenantId, name, email: `${u.userId}@example.com`, modules: ['MEDIA'], ...over });
  rows.adminUser.push(
    user(u1, 'Um de Teste'),
    user(u2, 'Dois de Teste'),
    user(ana, 'Ana de Teste'),
    user(coord, 'Coordenadora de Teste'),
    user(bia, 'Bia de Teste'),
    user({ ...u1, userId: SUSPENDED }, 'Rui', { status: AdminUserStatus.SUSPENDED }),
  );

  /** Cada chamada de `MediaTaskHistoryService.record` que gravou. */
  const recorded: Required<TaskHistoryInput>[] = [];
  const { record } = w.history;
  w.history.record = async (tx, input) => {
    const saved = await record.call(w.history, tx, input);
    recorded.push({ fromStatus: null, toStatus: null, meta: null, ...input } as Required<TaskHistoryInput>);
    return saved;
  };

  const summary = new TaskApprovalSummary({
    forCards: async () => new Map(),
    forTask: async () => [],
  } as unknown as ApprovalSummaryService);
  const read = new TasksReadService(w.prisma, w.assets, summary);
  const notify = new TaskNotificationsService(w.prisma, w.mailer, w.config, w.workflow, w.team);
  const routine = new TaskDueRoutine(w.prisma, new MediaRoutineRegistry(), w.history, notify, w.team);
  const activity = new TaskActivityService(w.prisma, read, w.auditService, w.requests, notify);
  const checklist = new TaskChecklistService(w.prisma, read, w.auditService);
  const materials = new TaskMaterialsService(w.prisma, read, w.auditService);
  const tasks = new TasksService(w.prisma, w.auditService, read, w.requests, w.team, w.pieceTypes, w.history, notify);

  let number = 0;
  return {
    ...w,
    rows,
    comments,
    seen,
    recorded,
    summary,
    read,
    notify,
    routine,
    activity,
    checklist,
    materials,
    tasks,
    /** Demanda gravada na igreja A; `over` vence. */
    task(id: string, over: Row = {}): Row {
      number += 1;
      const row = newRow('mediaTask', { id, tenantId: TENANT_A, number, title: 'Peça de teste', position: number * 1000, ...over });
      rows.mediaTask.push(row);
      return row;
    },
    /** A linha gravada. */
    stored(id: string): Row {
      return rows.mediaTask.find((t) => t.id === id)!;
    },
  };
}

export type TaskWorld = ReturnType<typeof taskWorld>;
