import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { MediaChannel, MediaTask, MediaTaskStatus, Prisma } from '@prisma/client';
import { type Paged, pageArgs, toPaged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthUser } from '../../auth/auth-user';
import { addDays, fmtDay, parseDay } from '../../ledger/core/ledger-dates';
import { mediaAccess } from '../access/media-access';
import { MEDIA_ASSET_INCLUDE, type MediaAssetDto } from '../assets/media-asset.dto';
import { MediaAssetsService } from '../assets/media-assets.service';
import type { PieceTypeQuestion } from '../settings/media-piece-type-defaults';
import type { BoardQueryDto, CalendarQueryDto, ListTasksQueryDto } from './dto/task-query.dto';
import { type TaskPermissions, taskPermissions, visibleTasksWhere } from './task-access';
import { TaskApprovalSummary, type TaskCardApproval } from './task-approval-summary';
import { type DueState, dueState, dueStateWhere, saoPauloDay } from './task-due-state';
import { BOARD_COLUMNS } from './task-transitions';

const NOT_FOUND = 'Demanda não encontrada.';
/** "Publicado" só cresce: o quadro traz as mais recentes. */
const PUBLISHED_CARDS = 20;
const CALENDAR_MAX_DAYS = 62;
const DAY_MS = 86_400_000;

type PersonRef = { id: string; name: string };

export type TaskCardDto = {
  id: string;
  number: number;
  title: string;
  pieceTypeName: string | null;
  status: MediaTaskStatus;
  position: number;
  urgent: boolean;
  dueDate: string | null;
  dueState: DueState;
  assignee: PersonRef | null;
  thumbUrl: string | null;
  checklist: { done: number; total: number };
  commentCount: number;
  approval: TaskCardApproval['approval'];
  request: { id: string; number: number } | null;
  ministryId: string | null;
  canAct: boolean;
};

export type TaskBoardDto = { columns: { status: MediaTaskStatus; total: number; cards: TaskCardDto[] }[] };

export type TaskCalendarItemDto = Pick<
  TaskCardDto,
  'id' | 'number' | 'title' | 'status' | 'dueDate' | 'dueState' | 'urgent' | 'assignee'
> & { publishDate: string | null };

export type ChecklistItemDto = { id: string; text: string; done: boolean; sortOrder: number };

export type TaskBriefingDto = {
  requestId: string;
  number: number;
  requesterName: string;
  objective: string;
  audience: string | null;
  mandatoryText: string | null;
  referenceLinks: string[];
  campaignStartDate: string | null;
  answers: { label: string; value: unknown }[];
  itemNotes: string | null;
  attachments: MediaAssetDto[];
};

export type TaskDetailDto = Omit<TaskCardDto, 'checklist'> & {
  description: string | null;
  channels: MediaChannel[];
  eventId: string | null;
  publishDate: string | null;
  publishedAt: string | null;
  publishedUrl: string | null;
  approvalRound: number;
  startedAt: string | null;
  approvedAt: string | null;
  canceledAt: string | null;
  cancelReason: string | null;
  createdBy: PersonRef | null;
  createdAt: string;
  briefing: TaskBriefingDto | null;
  checklist: ChecklistItemDto[];
  assets: MediaAssetDto[];
  deliverables: unknown[];
  permissions: TaskPermissions;
};

type TaskFilters = Pick<
  ListTasksQueryDto,
  'q' | 'assigneeId' | 'ministryId' | 'pieceTypeId' | 'urgent' | 'dueState' | 'requestId'
>;

const iso = (date: Date | null | undefined) => date?.toISOString() ?? null;
const distinct = (values: (string | null)[]) => [...new Set(values.filter((v): v is string => v !== null))];

/** Checklist da demanda, na ordem da tela. */
export async function readChecklist(
  db: Prisma.TransactionClient,
  tenantId: string,
  taskId: string,
): Promise<ChecklistItemDto[]> {
  const items = await db.mediaTaskChecklistItem.findMany({
    where: { tenantId, taskId },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    select: { id: true, text: true, done: true, sortOrder: true },
  });
  return items;
}

/** Leituras do quadro. Toda consulta de demanda começa por `scope`: a igreja e o que a pessoa vê. */
@Injectable()
export class TasksReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: MediaAssetsService,
    private readonly approvals: TaskApprovalSummary,
  ) {}

  /** A demanda, se a pessoa pode vê-la; de outra igreja ou de outro responsável é 404. */
  async findVisibleOrThrow(user: AuthUser, id: string, db: Prisma.TransactionClient = this.prisma): Promise<MediaTask> {
    const task = await db.mediaTask.findFirst({ where: { id, ...this.scope(user) } });
    if (!task) throw new NotFoundException(NOT_FOUND);
    return task;
  }

  async board(user: AuthUser, q: BoardQueryDto): Promise<TaskBoardDto> {
    const today = saoPauloDay();
    const where = this.where(user, q, today);
    const working = BOARD_COLUMNS.filter((s) => s !== 'PUBLISHED');
    const published = { ...where, status: 'PUBLISHED' as const };
    const [open, recent, publishedTotal] = await Promise.all([
      this.prisma.mediaTask.findMany({
        where: { ...where, status: { in: working } },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.mediaTask.findMany({
        where: published,
        orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
        take: PUBLISHED_CARDS,
      }),
      this.prisma.mediaTask.count({ where: published }),
    ]);
    const cards = await this.toCards(user, [...open, ...recent], today);
    return {
      columns: BOARD_COLUMNS.map((status) => {
        const own = cards.filter((c) => c.status === status);
        return { status, total: status === 'PUBLISHED' ? publishedTotal : own.length, cards: own };
      }),
    };
  }

  async list(user: AuthUser, q: ListTasksQueryDto): Promise<Paged<TaskCardDto>> {
    const today = saoPauloDay();
    const where: Prisma.MediaTaskWhereInput = {
      ...this.where(user, q, today),
      ...(q.status?.length ? { status: { in: q.status } } : q.includeCanceled ? {} : { status: { not: 'CANCELED' } }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.mediaTask.count({ where }),
      this.prisma.mediaTask.findMany({ where, orderBy: this.listOrder(q), ...pageArgs(q) }),
    ]);
    return toPaged(await this.toCards(user, rows, today), total, q);
  }

  /** Demandas com prazo ou data de publicação no intervalo; canceladas ficam de fora (D2). */
  async calendar(user: AuthUser, q: CalendarQueryDto): Promise<TaskCalendarItemDto[]> {
    const from = parseDay(q.from);
    const to = parseDay(q.to);
    const days = (to.getTime() - from.getTime()) / DAY_MS;
    if (days < 0 || days > CALENDAR_MAX_DAYS) {
      throw new BadRequestException(`O calendário mostra no máximo ${CALENDAR_MAX_DAYS} dias por vez.`);
    }
    const range = { gte: from, lt: addDays(to, 1) };
    const rows = await this.prisma.mediaTask.findMany({
      where: {
        tenantId: user.tenantId,
        ...visibleTasksWhere(mediaAccess(user), user.userId),
        status: { not: 'CANCELED' },
        OR: [{ dueDate: range }, { publishDate: range }],
      },
      orderBy: [{ dueDate: 'asc' }, { number: 'asc' }],
    });
    const today = saoPauloDay();
    const people = await this.people(user.tenantId, rows);
    return rows.map((t) => ({
      id: t.id,
      number: t.number,
      title: t.title,
      status: t.status,
      dueDate: fmtDay(t.dueDate),
      publishDate: fmtDay(t.publishDate),
      dueState: dueState(t.dueDate, t.status, today),
      urgent: t.urgent,
      assignee: people(t.assigneeId),
    }));
  }

  /** O cartão como está gravado agora. */
  async card(user: AuthUser, id: string): Promise<TaskCardDto> {
    const task = await this.findVisibleOrThrow(user, id);
    const [card] = await this.toCards(user, [task], saoPauloDay());
    return card;
  }

  async detail(user: AuthUser, id: string): Promise<TaskDetailDto> {
    const tenantId = user.tenantId;
    const task = await this.findVisibleOrThrow(user, id);
    const [[card], briefing, checklist, assets, deliverables] = await Promise.all([
      this.toCards(user, [task], saoPauloDay()),
      this.briefing(user, task),
      readChecklist(this.prisma, tenantId, id),
      this.materials(user, id),
      this.approvals.deliverablesFor(tenantId, id, user),
    ]);
    return {
      ...card,
      description: task.description,
      channels: task.channels,
      eventId: task.eventId,
      publishDate: fmtDay(task.publishDate),
      publishedAt: iso(task.publishedAt),
      publishedUrl: task.publishedUrl ?? null,
      approvalRound: task.approvalRound,
      startedAt: iso(task.startedAt),
      approvedAt: iso(task.approvedAt),
      canceledAt: iso(task.canceledAt),
      cancelReason: task.cancelReason ?? null,
      createdBy: task.createdById ? { id: task.createdById, name: task.createdByName ?? '' } : null,
      createdAt: task.createdAt.toISOString(),
      briefing,
      checklist,
      assets,
      deliverables,
      permissions: taskPermissions(mediaAccess(user), user.userId, task),
    };
  }

  /** Materiais do acervo anexados à demanda, na ordem em que entraram. */
  async materials(user: AuthUser, taskId: string): Promise<MediaAssetDto[]> {
    const tenantId = user.tenantId;
    const links = await this.prisma.mediaTaskAsset.findMany({
      where: { tenantId, taskId },
      orderBy: [{ createdAt: 'asc' }, { assetId: 'asc' }],
      select: { assetId: true },
    });
    if (links.length === 0) return [];
    const rows = await this.prisma.mediaAsset.findMany({
      where: { tenantId, id: { in: links.map((l) => l.assetId) } },
      include: MEDIA_ASSET_INCLUDE,
    });
    const rowOf = new Map(rows.map((r) => [r.id, r]));
    return this.assets.toDtoMany(links.flatMap((l) => rowOf.get(l.assetId) ?? []), user);
  }

  /** Igreja do JWT e o que a pessoa vê. Entra por último nos `where`, para nenhum filtro o trocar. */
  private scope(user: AuthUser): Prisma.MediaTaskWhereInput {
    return { tenantId: user.tenantId, ...visibleTasksWhere(mediaAccess(user), user.userId) };
  }

  private where(user: AuthUser, q: TaskFilters, today: Date): Prisma.MediaTaskWhereInput {
    const and: Prisma.MediaTaskWhereInput[] = [];
    if (q.q) {
      and.push({
        OR: [
          { title: { contains: q.q, mode: 'insensitive' } },
          // `number` é Int de 32 bits: número maior que isso não é demanda.
          ...(/^\d{1,9}$/.test(q.q) ? [{ number: Number(q.q) }] : []),
        ],
      });
    }
    if (q.dueState) and.push(dueStateWhere(q.dueState, today));
    return {
      ...(q.assigneeId ? { assigneeId: q.assigneeId === 'me' ? user.userId : q.assigneeId } : {}),
      ...(q.ministryId ? { ministryId: q.ministryId } : {}),
      ...(q.pieceTypeId ? { pieceTypeId: q.pieceTypeId } : {}),
      ...(q.urgent === undefined ? {} : { urgent: q.urgent }),
      ...(q.requestId ? { requestId: q.requestId } : {}),
      ...(and.length ? { AND: and } : {}),
      ...this.scope(user),
    };
  }

  private listOrder(q: ListTasksQueryDto): Prisma.MediaTaskOrderByWithRelationInput[] {
    const order = q.order ?? 'asc';
    if (q.sort === 'number') return [{ number: order }];
    if (q.sort === 'created') return [{ createdAt: order }, { number: order }];
    // Sem prazo sempre no fim: em `asc` o Postgres já põe os nulos por último.
    return [{ dueDate: order === 'asc' ? 'asc' : { sort: 'desc', nulls: 'last' } }, { number: 'asc' }];
  }

  /** Responsáveis em lote. O nome aparece mesmo de quem foi suspenso ou saiu da equipe. */
  private async people(
    tenantId: string,
    tasks: Pick<MediaTask, 'assigneeId'>[],
  ): Promise<(id: string | null) => PersonRef | null> {
    const ids = distinct(tasks.map((t) => t.assigneeId));
    const users = ids.length
      ? await this.prisma.adminUser.findMany({
          where: { tenantId, id: { in: ids } },
          select: { id: true, name: true, email: true },
        })
      : [];
    const nameOf = new Map(users.map((u) => [u.id, u.name?.trim() || u.email]));
    return (id) => (id ? { id, name: nameOf.get(id) ?? 'Usuário removido' } : null);
  }

  /** Cartões na ordem recebida, com uma consulta por assunto (nunca por cartão). */
  private async toCards(user: AuthUser, tasks: MediaTask[], today: Date): Promise<TaskCardDto[]> {
    if (tasks.length === 0) return [];
    const tenantId = user.tenantId;
    const access = mediaAccess(user);
    const taskIds = tasks.map((t) => t.id);
    const typeIds = distinct(tasks.map((t) => t.pieceTypeId));
    const requestIds = distinct(tasks.map((t) => t.requestId));
    const [types, requests, checklist, comments, people, approvals] = await Promise.all([
      typeIds.length
        ? this.prisma.mediaPieceType.findMany({ where: { tenantId, id: { in: typeIds } }, select: { id: true, name: true } })
        : [],
      requestIds.length
        ? this.prisma.mediaRequest.findMany({ where: { tenantId, id: { in: requestIds } }, select: { id: true, number: true } })
        : [],
      this.prisma.mediaTaskChecklistItem.groupBy({
        by: ['taskId', 'done'],
        where: { tenantId, taskId: { in: taskIds } },
        _count: { _all: true },
      }),
      this.prisma.mediaTaskComment.groupBy({
        by: ['taskId'],
        where: { tenantId, taskId: { in: taskIds } },
        _count: { _all: true },
      }),
      this.people(tenantId, tasks),
      this.approvals.forCards(tenantId, taskIds),
    ]);
    const typeOf = new Map(types.map((t) => [t.id, t.name]));
    const requestOf = new Map(requests.map((r) => [r.id, r]));
    const commentsOf = new Map(comments.map((c) => [c.taskId, c._count._all]));
    const checklistOf = new Map<string, { done: number; total: number }>();
    for (const group of checklist) {
      const sum = checklistOf.get(group.taskId) ?? { done: 0, total: 0 };
      sum.total += group._count._all;
      if (group.done) sum.done += group._count._all;
      checklistOf.set(group.taskId, sum);
    }

    return tasks.map((t) => {
      const summary = approvals.get(t.id);
      const request = t.requestId ? requestOf.get(t.requestId) : undefined;
      return {
        id: t.id,
        number: t.number,
        title: t.title,
        pieceTypeName: t.pieceTypeId ? (typeOf.get(t.pieceTypeId) ?? null) : null,
        status: t.status,
        position: t.position,
        urgent: t.urgent,
        dueDate: fmtDay(t.dueDate),
        dueState: dueState(t.dueDate, t.status, today),
        assignee: people(t.assigneeId),
        thumbUrl: summary?.thumbUrl ?? null,
        checklist: checklistOf.get(t.id) ?? { done: 0, total: 0 },
        commentCount: commentsOf.get(t.id) ?? 0,
        approval: summary?.approval ?? null,
        request: request ? { id: request.id, number: request.number } : null,
        ministryId: t.ministryId,
        canAct: taskPermissions(access, user.userId, t).canAct,
      };
    });
  }

  /** Resumo do pedido de origem. Sem telefone nem e-mail: quem precisa abre o pedido. */
  private async briefing(user: AuthUser, task: MediaTask): Promise<TaskBriefingDto | null> {
    if (!task.requestId) return null;
    const tenantId = user.tenantId;
    const requestId = task.requestId;
    const [request, item, files] = await Promise.all([
      this.prisma.mediaRequest.findFirst({ where: { id: requestId, tenantId } }),
      task.requestItemId
        ? this.prisma.mediaRequestItem.findFirst({ where: { id: task.requestItemId, tenantId } })
        : null,
      this.prisma.mediaAsset.findMany({
        where: { tenantId, requestAttachments: { some: { requestId } } },
        orderBy: { createdAt: 'asc' },
        include: MEDIA_ASSET_INCLUDE,
      }),
    ]);
    if (!request) return null;
    // O tipo da peça pedida, que pode não ser mais o da demanda.
    const type = item ? await this.prisma.mediaPieceType.findFirst({ where: { id: item.pieceTypeId, tenantId } }) : null;
    const questions = (Array.isArray(type?.extraQuestions) ? type.extraQuestions : []) as PieceTypeQuestion[];
    const labelOf = new Map(questions.map((q) => [q.key, q.label]));
    return {
      requestId,
      number: request.number,
      requesterName: request.requesterName,
      objective: request.objective,
      audience: request.audience,
      mandatoryText: request.mandatoryText,
      referenceLinks: request.referenceLinks,
      campaignStartDate: fmtDay(request.campaignStartDate),
      answers: Object.entries((item?.answers ?? {}) as Record<string, unknown>).map(([key, value]) => ({
        label: labelOf.get(key) ?? key,
        value,
      })),
      itemNotes: item?.notes ?? null,
      attachments: await this.assets.toDtoMany(files, user),
    };
  }
}
