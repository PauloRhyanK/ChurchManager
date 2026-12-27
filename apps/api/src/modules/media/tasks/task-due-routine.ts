import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { MediaTask, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { addDays, fmtDay } from '../../ledger/core/ledger-dates';
import { MediaTeamService } from '../settings/media-team.service';
import { MediaRoutineRegistry } from '../worker/media-routine.registry';
import { MediaTaskHistoryService } from './media-task-history.service';
import { DUE_SOON_DAYS, DUE_STATUSES, inNotifyWindow, saoPauloDay } from './task-due-state';
import { TaskNotificationsService } from './task-notifications.service';
import { lockTask } from './task-write';

type DueKind = 'DUE_REMINDER' | 'OVERDUE_NOTICE';
type DueTask = Pick<MediaTask, 'id' | 'tenantId' | 'assigneeId' | 'dueDate'>;

/**
 * Rotina `media-task-due-notices` (a cada 30 min, só das 8h às 20h): avisa uma vez por demanda e por
 * prazo. O evento gravado, com a data do prazo, é a memória de que já avisou; prazo novo rearma.
 */
@Injectable()
export class TaskDueRoutine implements OnModuleInit {
  private readonly logger = new Logger(TaskDueRoutine.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly routines: MediaRoutineRegistry,
    private readonly history: MediaTaskHistoryService,
    private readonly notifications: TaskNotificationsService,
    private readonly team: MediaTeamService,
  ) {}

  onModuleInit(): void {
    this.routines.register('media-task-due-notices', 30, async () => {
      await this.run();
    });
  }

  /** Quantos avisos foram gravados nesta rodada, somando todas as igrejas. */
  async run(now: Date = new Date()): Promise<{ reminders: number; overdue: number }> {
    const result = { reminders: 0, overdue: 0 };
    if (!inNotifyWindow(now)) return result;
    const today = saoPauloDay(now);
    const tasks = await this.prisma.mediaTask.findMany({
      where: { status: { in: DUE_STATUSES }, dueDate: { lt: addDays(today, DUE_SOON_DAYS + 1) } },
      select: { id: true, tenantId: true, assigneeId: true, dueDate: true },
      orderBy: { dueDate: 'asc' },
    });
    const noticed = await this.noticed(this.prisma, tasks.map((t) => t.id));
    for (const task of tasks) {
      const kind = kindOf(task, today);
      if (noticed.has(noticeKey(task, kind))) continue;
      try {
        if (!(await this.recordOnce(task, kind))) continue;
        result[kind === 'OVERDUE_NOTICE' ? 'overdue' : 'reminders'] += 1;
        await this.notifications.due(task.tenantId, task.id, kind === 'OVERDUE_NOTICE' ? 'OVERDUE' : 'DUE_SOON');
      } catch (error) {
        this.logger.warn(`Aviso de prazo da demanda ${task.id} fica para a próxima rodada: ${(error as Error).message}`);
      }
    }
    return result;
  }

  /** Grava o evento se ainda não existe; a trava da demanda impede dois workers de avisar em dobro. */
  private async recordOnce(task: DueTask, kind: DueKind): Promise<boolean> {
    // Lembrete só tem o responsável como destino: sem ele, espera alguém ser atribuído.
    if (kind === 'DUE_REMINDER' && !(task.assigneeId && (await this.team.has(task.tenantId, task.assigneeId)))) return false;
    return this.prisma.$transaction(async (tx) => {
      await lockTask(tx, task.id);
      const { id, tenantId, assigneeId, dueDate } = task;
      const same = { id, tenantId, assigneeId, dueDate, status: { in: DUE_STATUSES } };
      if (!(await tx.mediaTask.findFirst({ where: same, select: { id: true } }))) return false; // mudou desde a leitura
      if ((await this.noticed(tx, [id])).has(noticeKey(task, kind))) return false;
      await this.history.record(tx, { tenantId, taskId: id, kind, meta: { dueDate: fmtDay(dueDate) }, actor: null });
      return true;
    });
  }

  /** Avisos já gravados destas demandas, como `demanda|tipo|prazo`. */
  private async noticed(db: Prisma.TransactionClient, taskIds: string[]): Promise<Set<string>> {
    const events = await db.mediaTaskEvent.findMany({
      where: { taskId: { in: taskIds }, kind: { in: ['DUE_REMINDER', 'OVERDUE_NOTICE'] } },
      select: { taskId: true, kind: true, meta: true },
    });
    return new Set(events.map((e) => `${e.taskId}|${e.kind}|${(e.meta as { dueDate?: string } | null)?.dueDate}`));
  }
}

const kindOf = (task: DueTask, today: Date): DueKind => (task.dueDate! < today ? 'OVERDUE_NOTICE' : 'DUE_REMINDER');
const noticeKey = (task: DueTask, kind: DueKind) => `${task.id}|${kind}|${fmtDay(task.dueDate)}`;
