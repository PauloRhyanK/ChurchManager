import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { MediaTask, MediaTaskStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { type AuditActor, AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { fmtDay, parseDay } from '../../ledger/core/ledger-dates';
import { mediaAccess } from '../access/media-access';
import { MediaRequestsService } from '../requests/media-requests.service';
import { MediaPieceTypesService } from '../settings/media-piece-types.service';
import { MediaTeamService } from '../settings/media-team.service';
import type { CancelTaskDto, CreateTaskDto, MoveTaskDto, PublishTaskDto, UpdateTaskDto } from './dto/task-write.dto';
import { MediaTaskHistoryService } from './media-task-history.service';
import { type TaskPermissions, taskPermissions } from './task-access';
import { POSITION_STEP, positionBetween, renumbered } from './task-position';
import { resolveMove } from './task-transitions';
import { type TaskCardDto, type TaskDetailDto, TasksReadService } from './tasks-read.service';

const EDIT_FORBIDDEN = 'Só a equipe de mídia cria e edita demandas.';

type TaskActor = { id: string; name: string };

/** Onde o cartão cai no destino: depois de um cartão (`null` = topo), no topo, no fim ou onde está. */
type ColumnPlace = 'top' | 'bottom' | 'keep' | { after: string | null };

type ColumnChange = {
  to: MediaTaskStatus;
  place: ColumnPlace;
  /** `null` = sistema. */
  actor: TaskActor | null;
  meta?: Record<string, unknown> | null;
  publishedAt?: Date | null;
  publishedUrl?: string | null;
};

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

  /** Muda de coluna ou só a ordem. Responde o cartão como ficou gravado: com dois movendo, vale o último. */
  async move(user: AuthUser, id: string, dto: MoveTaskDto): Promise<TaskCardDto> {
    await this.read.findVisibleOrThrow(user, id);
    const actor = await this.requests.actorOf(user);
    await this.prisma.$transaction(async (tx) => {
      await this.lockTasks(tx, user.tenantId);
      const task = await this.read.findVisibleOrThrow(user, id, tx);
      const kind = resolveMove({
        from: task.status,
        to: dto.toStatus,
        perms: this.permissions(user, task),
        hasApprovers: await this.hasApprovers(tx, task),
        reason: dto.reason,
      });
      await this.changeColumn(tx, task, {
        to: dto.toStatus,
        place: { after: dto.afterTaskId },
        actor,
        meta: kind === 'FORCED' ? { manual: true, reason: dto.reason } : null,
      });
    });
    return this.read.card(user, id);
  }

  /** Só de "Aprovado", com data e link opcionais. */
  async publish(user: AuthUser, id: string, dto: PublishTaskDto): Promise<TaskCardDto> {
    return this.act(user, id, 'canEdit', 'Só a equipe de mídia publica demandas.', (tx, task, actor) => {
      if (task.status !== 'APPROVED') throw new ConflictException('Só dá para publicar uma demanda aprovada.');
      return this.changeColumn(tx, task, {
        to: 'PUBLISHED',
        place: 'top',
        actor,
        publishedAt: dto.publishedAt ? new Date(dto.publishedAt) : null,
        publishedUrl: dto.publishedUrl,
      });
    });
  }

  async cancel(user: AuthUser, id: string, dto: CancelTaskDto): Promise<TaskCardDto> {
    return this.act(user, id, 'canAdmin', 'Só a coordenação cancela demandas.', (tx, task, actor) => {
      if (task.status === 'CANCELED') throw new ConflictException('Esta demanda já está cancelada.');
      return this.changeColumn(tx, task, { to: 'CANCELED', place: 'keep', actor, meta: { reason: dto.reason } });
    });
  }

  /** Volta para o fim de "A fazer". */
  async reopen(user: AuthUser, id: string): Promise<TaskCardDto> {
    return this.act(user, id, 'canAdmin', 'Só a coordenação reabre demandas.', (tx, task, actor) => {
      if (task.status !== 'CANCELED') throw new ConflictException('Só dá para reabrir uma demanda cancelada.');
      return this.changeColumn(tx, task, { to: 'TODO', place: 'bottom', actor });
    });
  }

  /**
   * Movimento feito pelo sistema (envio de versão, decisão do aprovador), para o topo da coluna. Não aplica a
   * tabela das pessoas (D3): quem chama responde pelo quando. Só recusa demanda cancelada.
   */
  async systemMove(taskId: string, toStatus: MediaTaskStatus, meta?: Record<string, unknown>): Promise<void> {
    const found = await this.prisma.mediaTask.findFirst({ where: { id: taskId }, select: { tenantId: true } });
    if (!found) throw new NotFoundException('Demanda não encontrada.');
    await this.prisma.$transaction(async (tx) => {
      await this.lockTasks(tx, found.tenantId);
      const task = await tx.mediaTask.findFirst({ where: { id: taskId, tenantId: found.tenantId } });
      if (!task) throw new NotFoundException('Demanda não encontrada.');
      if (task.status === 'CANCELED') throw new ConflictException('Esta demanda está cancelada.');
      if (task.status === toStatus) return;
      await this.changeColumn(tx, task, { to: toStatus, place: 'top', actor: null, meta });
    });
  }

  /** Ação que exige mais que ver a demanda: 404 para quem não a vê, 403 para quem só não pode agir. */
  private async act(
    user: AuthUser,
    id: string,
    needs: 'canEdit' | 'canAdmin',
    forbidden: string,
    work: (tx: Prisma.TransactionClient, task: MediaTask, actor: TaskActor) => Promise<void>,
  ): Promise<TaskCardDto> {
    const seen = await this.read.findVisibleOrThrow(user, id);
    if (!this.permissions(user, seen)[needs]) throw new ForbiddenException(forbidden);
    const actor = await this.requests.actorOf(user);
    await this.prisma.$transaction(async (tx) => {
      await this.lockTasks(tx, user.tenantId);
      await work(tx, await this.read.findVisibleOrThrow(user, id, tx), actor);
    });
    return this.read.card(user, id);
  }

  /**
   * O único lugar que muda `status` e `position`. Roda com a trava da igreja e a demanda relida. Na mesma coluna só
   * troca a ordem, sem histórico nem auditoria.
   */
  private async changeColumn(tx: Prisma.TransactionClient, task: MediaTask, change: ColumnChange): Promise<void> {
    const { to, actor } = change;
    const meta = change.meta ?? null;
    const position = await this.positionFor(tx, task, to, change.place);
    if (task.status === to) {
      await tx.mediaTask.update({ where: { id: task.id }, data: { position } });
      return;
    }
    await tx.mediaTask.update({ where: { id: task.id }, data: { status: to, position, ...columnDates(task, change) } });
    const reopened = task.status === 'CANCELED';
    const [kind, action] = reopened
      ? ['REOPENED', 'REOPEN']
      : to === 'CANCELED'
        ? ['CANCELED', 'CANCEL']
        : to === 'PUBLISHED'
          ? ['PUBLISHED', 'PUBLISH']
          : ['STATUS_CHANGED', 'MOVE'];
    await this.history.record(tx, {
      tenantId: task.tenantId,
      taskId: task.id,
      kind,
      fromStatus: task.status,
      toStatus: to,
      meta,
      actor,
    });
    await this.recordAudit(tx, task, actor, action, { before: { status: task.status }, after: { status: to }, meta });
  }

  /** Posição no destino; sem espaço entre os vizinhos, renumera a coluna inteira. */
  private async positionFor(
    tx: Prisma.TransactionClient,
    task: MediaTask,
    to: MediaTaskStatus,
    place: ColumnPlace,
  ): Promise<number> {
    if (place === 'keep') return task.position;
    const where = { tenantId: task.tenantId, status: to, id: { not: task.id } };
    if (place === 'bottom') {
      const { _max } = await tx.mediaTask.aggregate({ where, _max: { position: true } });
      return positionBetween(_max.position, null)!;
    }
    const afterTaskId = place === 'top' ? null : place.after;
    const column = await tx.mediaTask.findMany({
      where,
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      select: { id: true, position: true },
      ...(afterTaskId === null ? { take: 1 } : {}),
    });
    const i = afterTaskId === null ? -1 : column.findIndex((c) => c.id === afterTaskId);
    const gone = afterTaskId !== null && i === -1; // a âncora saiu da coluna: vai para o fim
    const prev = gone ? column.at(-1) : i >= 0 ? column[i] : undefined;
    const next = gone ? undefined : column[i + 1];
    const position = positionBetween(prev?.position ?? null, next?.position ?? null);
    if (position !== null) return position;

    const ids = column.map((c) => c.id);
    ids.splice(i + 1, 0, task.id);
    for (const row of renumbered(ids)) {
      if (row.id !== task.id) await tx.mediaTask.update({ where: { id: row.id }, data: { position: row.position } });
    }
    return (i + 2) * POSITION_STEP;
  }

  /** O tipo da peça tem cadeia de aprovação? Demanda sem tipo não tem. */
  private async hasApprovers(tx: Prisma.TransactionClient, task: MediaTask): Promise<boolean> {
    if (!task.pieceTypeId) return false;
    const type = await tx.mediaPieceType.findFirst({
      where: { id: task.pieceTypeId, tenantId: task.tenantId },
      select: { approvalChain: true },
    });
    return Array.isArray(type?.approvalChain) && type.approvalChain.length > 0;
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

/** Datas e textos que acompanham a troca de coluna (D4). */
function columnDates(task: MediaTask, change: ColumnChange): Prisma.MediaTaskUncheckedUpdateInput {
  const now = new Date();
  const unpublished = { publishedAt: null, publishedUrl: null };
  if (task.status === 'CANCELED') return { ...unpublished, canceledAt: null, cancelReason: null, approvedAt: null };
  const leaving = task.status === 'PUBLISHED' && change.to !== 'CANCELED' ? unpublished : {};
  switch (change.to) {
    case 'IN_PROGRESS':
      return { ...leaving, startedAt: task.startedAt ?? now };
    case 'IN_APPROVAL':
    case 'CHANGES_REQUESTED':
      return { ...leaving, approvedAt: null };
    case 'APPROVED':
      return { ...leaving, ...(task.status === 'PUBLISHED' ? {} : { approvedAt: now }) };
    case 'PUBLISHED':
      return { publishedAt: change.publishedAt ?? now, publishedUrl: change.publishedUrl ?? null };
    case 'CANCELED':
      return { canceledAt: now, cancelReason: String(change.meta?.reason ?? '') || null };
    default:
      return leaving;
  }
}
