import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { MediaTask, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { type AuditActor, AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { fmtDay, parseDay } from '../../ledger/core/ledger-dates';
import { mediaAccess } from '../access/media-access';
import { MediaRequestsService } from '../requests/media-requests.service';
import { MediaPieceTypesService } from '../settings/media-piece-types.service';
import { MediaTeamService } from '../settings/media-team.service';
import type { CreateTaskDto, UpdateTaskDto } from './dto/task-write.dto';
import { MediaTaskHistoryService } from './media-task-history.service';
import { type TaskPermissions, taskPermissions } from './task-access';
import { POSITION_STEP } from './task-position';
import { type TaskDetailDto, TasksReadService } from './tasks-read.service';

const EDIT_FORBIDDEN = 'Só a equipe de mídia cria e edita demandas.';

const dayOrNull = (value: string | null | undefined) => (value ? parseDay(value) : null);

/** Textos do `defaultChecklist` do tipo (lista de textos em JSON), sem vazios, até 255 caracteres. */
function checklistOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => (typeof v === 'string' && v.trim() ? [v.trim().slice(0, 255)] : []));
}

/** Escritas da demanda. O que muda e o rastro (histórico e auditoria) entram na mesma transação. */
@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly read: TasksReadService,
    private readonly requests: MediaRequestsService,
    private readonly team: MediaTeamService,
    private readonly pieceTypes: MediaPieceTypesService,
    private readonly history: MediaTaskHistoryService,
  ) {}

  /** Demanda sem pedido de origem: entra no fim de "A fazer", com o checklist padrão do tipo. */
  async create(user: AuthUser, dto: CreateTaskDto): Promise<TaskDetailDto> {
    const tenantId = user.tenantId;
    if (!this.permissions(user, { assigneeId: null }).canEdit) throw new ForbiddenException(EDIT_FORBIDDEN);
    await this.assertReferences(tenantId, dto);
    const type = dto.pieceTypeId ? await this.pieceTypes.getOrThrow(tenantId, dto.pieceTypeId) : null;
    const actor = await this.requests.actorOf(user);

    const id = await this.prisma.$transaction(async (tx) => {
      await this.lockTasks(tx, tenantId);
      const [numbers, positions] = [
        await tx.mediaTask.aggregate({ where: { tenantId }, _max: { number: true } }),
        await tx.mediaTask.aggregate({ where: { tenantId, status: 'TODO' }, _max: { position: true } }),
      ];
      const task = await tx.mediaTask.create({
        data: {
          tenantId,
          number: (numbers._max.number ?? 0) + 1,
          title: dto.title,
          description: dto.description ?? null,
          pieceTypeId: type?.id ?? null,
          status: 'TODO',
          urgent: dto.urgent ?? false,
          assigneeId: dto.assigneeId ?? null,
          dueDate: dayOrNull(dto.dueDate),
          publishDate: dayOrNull(dto.publishDate),
          channels: [...(dto.channels ?? [])],
          ministryId: dto.ministryId ?? null,
          eventId: dto.eventId ?? null,
          position: (positions._max.position ?? 0) + POSITION_STEP,
          createdById: actor.id,
          createdByName: actor.name,
        },
      });
      const checklist = checklistOf(type?.defaultChecklist);
      if (checklist.length > 0) {
        await tx.mediaTaskChecklistItem.createMany({
          data: checklist.map((text, sortOrder) => ({ tenantId, taskId: task.id, text, sortOrder })),
        });
      }
      await this.history.record(tx, { tenantId, taskId: task.id, kind: 'CREATED', toStatus: 'TODO', actor });
      await this.recordAudit(tx, task, actor, 'CREATE', { after: task });
      return task.id;
    });
    return this.read.detail(user, id);
  }

  /** Campo ausente não muda; `null` limpa. Trocar o tipo não mexe no checklist. */
  async update(user: AuthUser, id: string, dto: UpdateTaskDto): Promise<TaskDetailDto> {
    const tenantId = user.tenantId;
    const seen = await this.read.findVisibleOrThrow(user, id);
    if (!this.permissions(user, seen).canEdit) throw new ForbiddenException(EDIT_FORBIDDEN);
    await this.assertReferences(tenantId, {
      // Quem já é o responsável pode ter saído da equipe: só a troca é conferida.
      assigneeId: dto.assigneeId === seen.assigneeId ? null : dto.assigneeId,
      ministryId: dto.ministryId,
      eventId: dto.eventId,
    });
    if (dto.pieceTypeId) await this.pieceTypes.getOrThrow(tenantId, dto.pieceTypeId);
    const actor = await this.requests.actorOf(user);

    await this.prisma.$transaction(async (tx) => {
      const task = await this.read.findVisibleOrThrow(user, id, tx);
      const { data, before, after } = changesOf(task, dto);
      if (Object.keys(after).length === 0) return;
      await tx.mediaTask.update({ where: { id }, data });
      if ('assigneeId' in after) {
        const meta = { from: before.assigneeId, to: after.assigneeId };
        await this.history.record(tx, { tenantId, taskId: id, kind: 'ASSIGNED', meta, actor });
      }
      if ('dueDate' in after) {
        const meta = { from: before.dueDate, to: after.dueDate };
        await this.history.record(tx, { tenantId, taskId: id, kind: 'DUE_CHANGED', meta, actor });
      }
      await this.recordAudit(tx, task, actor, 'UPDATE', { before, after });
    });
    return this.read.detail(user, id);
  }

  private permissions(user: AuthUser, task: { assigneeId: string | null }): TaskPermissions {
    return taskPermissions(mediaAccess(user), user.userId, task);
  }

  /** Trava por igreja, a mesma do aceite do pedido: número e posição não se repetem em paralelo. */
  private async lockTasks(tx: Prisma.TransactionClient, tenantId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'media-task-' + tenantId}))`;
  }

  private async assertReferences(
    tenantId: string,
    refs: { assigneeId?: string | null; ministryId?: string | null; eventId?: string | null },
  ): Promise<void> {
    if (refs.assigneeId && !(await this.team.has(tenantId, refs.assigneeId))) {
      throw new BadRequestException('O responsável precisa ser um usuário ativo com permissão de mídia.');
    }
    if (refs.ministryId) {
      const where = { id: refs.ministryId, tenantId };
      if (!(await this.prisma.ministry.findFirst({ where, select: { id: true } }))) {
        throw new NotFoundException('Ministério não encontrado.');
      }
    }
    if (refs.eventId) {
      const where = { id: refs.eventId, tenantId };
      if (!(await this.prisma.event.findFirst({ where, select: { id: true } }))) {
        throw new NotFoundException('Evento não encontrado.');
      }
    }
  }

  private recordAudit(
    tx: Prisma.TransactionClient,
    task: Pick<MediaTask, 'id' | 'tenantId'>,
    actor: AuditActor | null,
    action: string,
    change: { before?: unknown; after?: unknown; meta?: unknown },
  ): Promise<void> {
    return this.audit.record(
      { tenantId: task.tenantId, actor, module: 'media', entityType: 'MediaTask', entityId: task.id, action, ...change },
      tx,
    );
  }
}

/** Só os campos que vieram e mudaram: colunas para gravar e o antes e depois para o rastro (datas em `AAAA-MM-DD`). */
function changesOf(task: MediaTask, dto: UpdateTaskDto) {
  const data: Prisma.MediaTaskUncheckedUpdateInput = {};
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const change = (key: keyof UpdateTaskDto, prev: unknown, next: unknown, column: Prisma.MediaTaskUncheckedUpdateInput) => {
    if (JSON.stringify(prev ?? null) === JSON.stringify(next ?? null)) return;
    Object.assign(data, column);
    before[key] = prev ?? null;
    after[key] = next ?? null;
  };
  if (dto.title !== undefined) change('title', task.title, dto.title, { title: dto.title });
  if (dto.description !== undefined) change('description', task.description, dto.description, { description: dto.description });
  if (dto.pieceTypeId !== undefined) change('pieceTypeId', task.pieceTypeId, dto.pieceTypeId, { pieceTypeId: dto.pieceTypeId });
  if (dto.assigneeId !== undefined) change('assigneeId', task.assigneeId, dto.assigneeId, { assigneeId: dto.assigneeId });
  if (dto.dueDate !== undefined) change('dueDate', fmtDay(task.dueDate), dto.dueDate, { dueDate: dayOrNull(dto.dueDate) });
  if (dto.publishDate !== undefined) {
    change('publishDate', fmtDay(task.publishDate), dto.publishDate, { publishDate: dayOrNull(dto.publishDate) });
  }
  if (dto.channels !== undefined) change('channels', task.channels, dto.channels ?? [], { channels: [...(dto.channels ?? [])] });
  if (dto.ministryId !== undefined) change('ministryId', task.ministryId, dto.ministryId, { ministryId: dto.ministryId });
  if (dto.eventId !== undefined) change('eventId', task.eventId, dto.eventId, { eventId: dto.eventId });
  if (dto.urgent !== undefined) change('urgent', task.urgent, dto.urgent, { urgent: dto.urgent });
  return { data, before, after };
}
