import { Injectable, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { MediaRoutineRegistry } from '../worker/media-routine.registry';
import { ApprovalLibraryService } from './approval-library.service';
import { ApprovalNotifierService } from './approval-notifier.service';
import { isReminderWindow } from './approval-rules';

/** Rotinas do `media-worker`: um lembrete por etapa vencida e a limpeza de versões não aprovadas. */
@Injectable()
export class ApprovalRoutines implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: MediaRoutineRegistry,
    private readonly notifier: ApprovalNotifierService,
    private readonly library: ApprovalLibraryService,
  ) {}

  onModuleInit(): void {
    this.registry.register('media-approval-reminders', 30, async () => {
      await this.remind();
    });
    this.registry.register('media-approval-file-cleanup', 30, async () => {
      await this.library.purgeUnapproved();
    });
  }

  /** Um único lembrete por etapa, só de dia e só com a demanda em aprovação. */
  async remind(now: Date = new Date()): Promise<number> {
    if (!isReminderWindow(now)) return 0;
    const late = await this.prisma.mediaApprovalStep.findMany({
      where: { status: 'OPEN', dueAt: { lt: now }, remindedAt: null },
      orderBy: { dueAt: 'asc' },
      select: { id: true, deliverableId: true },
    });
    if (late.length === 0) return 0;
    const versions = await this.prisma.mediaDeliverable.findMany({
      where: { id: { in: late.map((s) => s.deliverableId) } },
      select: { id: true, taskId: true },
    });
    const tasks = await this.prisma.mediaTask.findMany({
      where: { id: { in: versions.map((v) => v.taskId) }, status: 'IN_APPROVAL' },
      select: { id: true },
    });
    const live = new Set(tasks.map((t) => t.id));
    const inApproval = new Set(versions.filter((v) => live.has(v.taskId)).map((v) => v.id));
    let reminded = 0;
    for (const step of late.filter((s) => inApproval.has(s.deliverableId))) {
      const { count } = await this.prisma.mediaApprovalStep.updateMany({
        where: { id: step.id, remindedAt: null, status: 'OPEN' },
        data: { remindedAt: now },
      });
      if (count !== 1) continue;
      await this.notifier.overdue(step.id);
      reminded += 1;
    }
    return reminded;
  }
}
