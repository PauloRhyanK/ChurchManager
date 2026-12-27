import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import type { AddChecklistItemDto, UpdateChecklistItemDto } from './dto/task-write.dto';
import { auditPart, lockTask } from './task-write';
import { type ChecklistItemDto, readChecklist, TasksReadService } from './tasks-read.service';

export const MAX_ITEMS = 30;

/** Checklist da demanda. Quem vê a demanda pode mexer; toda escrita devolve a lista como ficou. */
@Injectable()
export class TaskChecklistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly read: TasksReadService,
    private readonly audit: AuditService,
  ) {}

  async add(user: AuthUser, taskId: string, dto: AddChecklistItemDto): Promise<ChecklistItemDto[]> {
    return this.write(user, taskId, async (tx, task) => {
      const where = { tenantId: task.tenantId, taskId };
      if ((await tx.mediaTaskChecklistItem.count({ where })) >= MAX_ITEMS) {
        throw new ConflictException(`O checklist já está no limite de ${MAX_ITEMS} itens.`);
      }
      const { _max } = await tx.mediaTaskChecklistItem.aggregate({ where, _max: { sortOrder: true } });
      const item = await tx.mediaTaskChecklistItem.create({
        data: { ...where, text: dto.text, sortOrder: (_max.sortOrder ?? -1) + 1 },
      });
      await auditPart(this.audit, tx, task, user.userId, { part: 'checklist', op: 'add', itemId: item.id });
    });
  }

  async update(user: AuthUser, taskId: string, itemId: string, dto: UpdateChecklistItemDto): Promise<ChecklistItemDto[]> {
    return this.write(user, taskId, async (tx, task) => {
      await this.assertItem(tx, task.tenantId, taskId, itemId);
      const mark = dto.done ? { doneById: user.userId, doneAt: new Date() } : { doneById: null, doneAt: null };
      await tx.mediaTaskChecklistItem.update({
        where: { id: itemId },
        data: {
          ...(dto.text !== undefined ? { text: dto.text } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          ...(dto.done !== undefined ? { done: dto.done, ...mark } : {}),
        },
      });
      await auditPart(this.audit, tx, task, user.userId, { part: 'checklist', op: 'update', itemId });
    });
  }

  async remove(user: AuthUser, taskId: string, itemId: string): Promise<ChecklistItemDto[]> {
    return this.write(user, taskId, async (tx, task) => {
      await this.assertItem(tx, task.tenantId, taskId, itemId);
      await tx.mediaTaskChecklistItem.delete({ where: { id: itemId } });
      await auditPart(this.audit, tx, task, user.userId, { part: 'checklist', op: 'remove', itemId });
    });
  }

  private async write(
    user: AuthUser,
    taskId: string,
    work: (tx: Prisma.TransactionClient, task: { id: string; tenantId: string }) => Promise<void>,
  ): Promise<ChecklistItemDto[]> {
    const task = await this.read.findVisibleOrThrow(user, taskId);
    await this.prisma.$transaction(async (tx) => {
      await lockTask(tx, taskId);
      await work(tx, task);
    });
    return readChecklist(this.prisma, user.tenantId, taskId);
  }

  private async assertItem(tx: Prisma.TransactionClient, tenantId: string, taskId: string, id: string): Promise<void> {
    const item = await tx.mediaTaskChecklistItem.findFirst({ where: { id, tenantId, taskId }, select: { id: true } });
    if (!item) throw new NotFoundException('Item do checklist não encontrado.');
  }
}
