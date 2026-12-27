import { Injectable } from '@nestjs/common';
import { type MediaTaskStatus, type Prisma } from '@prisma/client';
import { type Paged, pageArgs, toPaged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthUser } from '../../auth/auth-user';
import { mediaAccess } from '../access/media-access';
import type { ListTasksQueryDto } from './media-requests.dto';

export type TaskListItem = {
  id: string;
  number: number;
  title: string;
  pieceTypeName: string | null;
  status: MediaTaskStatus;
  urgent: boolean;
  assignee: { id: string; name: string } | null;
  dueDate: string | null;
  request: { id: string; number: number } | null;
};

const ymd = (date: Date) => date.toISOString().slice(0, 10);
const TEAM_NAME_FALLBACK = 'Equipe de mídia';

/** Lista simples de demandas (a tela completa vem na etapa 3). */
@Injectable()
export class MediaTasksListService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Quem não é da equipe (`MEDIA` `EDIT`) nem da coordenação (`MEDIA_ADMIN` `EDIT`) só vê as
   * demandas dele: o filtro `assigneeId` pedido é ignorado.
   */
  async list(user: AuthUser, q: ListTasksQueryDto): Promise<Paged<TaskListItem>> {
    const tenantId = user.tenantId;
    const access = mediaAccess(user);
    const onlyMine = !access.isTeam && !access.isAdmin;
    const assigneeId = onlyMine ? user.userId : q.assigneeId;
    const search = q.q;
    const where: Prisma.MediaTaskWhereInput = {
      tenantId,
      ...(q.status?.length ? { status: { in: q.status } } : {}),
      ...(assigneeId ? { assigneeId } : {}),
      ...(q.requestId ? { requestId: q.requestId } : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              ...(/^\d{1,9}$/.test(search) ? [{ number: Number(search) }] : []),
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.mediaTask.count({ where }),
      this.prisma.mediaTask.findMany({
        where,
        orderBy: [{ dueDate: 'asc' }, { number: 'asc' }],
        ...pageArgs(q),
      }),
    ]);

    const ids = <T>(values: (T | null)[]) => [...new Set(values.filter((v): v is T => v !== null))];
    const itemIds = ids(rows.map((r) => r.requestItemId));
    const typeIds = ids(rows.map((r) => r.pieceTypeId));
    const requestIds = ids(rows.map((r) => r.requestId));
    const assigneeIds = ids(rows.map((r) => r.assigneeId));
    const [items, types, requests, assignees] = await Promise.all([
      itemIds.length ? this.prisma.mediaRequestItem.findMany({ where: { tenantId, id: { in: itemIds } } }) : [],
      typeIds.length ? this.prisma.mediaPieceType.findMany({ where: { tenantId, id: { in: typeIds } } }) : [],
      requestIds.length ? this.prisma.mediaRequest.findMany({ where: { tenantId, id: { in: requestIds } } }) : [],
      assigneeIds.length
        ? this.prisma.adminUser.findMany({ where: { tenantId, id: { in: assigneeIds } }, select: { id: true, name: true } })
        : [],
    ]);
    const itemOf = new Map(items.map((i) => [i.id, i]));
    const typeOf = new Map(types.map((t) => [t.id, t]));
    const requestOf = new Map(requests.map((r) => [r.id, r]));
    const assigneeOf = new Map(assignees.map((a) => [a.id, a]));

    return toPaged(
      rows.map((t): TaskListItem => {
        const item = t.requestItemId ? itemOf.get(t.requestItemId) : undefined;
        const type = t.pieceTypeId ? typeOf.get(t.pieceTypeId) : undefined;
        const request = t.requestId ? requestOf.get(t.requestId) : undefined;
        return {
          id: t.id,
          number: t.number,
          title: t.title,
          pieceTypeName: item?.pieceTypeName ?? type?.name ?? null,
          status: t.status,
          urgent: t.urgent,
          assignee: t.assigneeId
            ? { id: t.assigneeId, name: assigneeOf.get(t.assigneeId)?.name?.trim() || TEAM_NAME_FALLBACK }
            : null,
          dueDate: t.dueDate ? ymd(t.dueDate) : null,
          request: request ? { id: request.id, number: request.number } : null,
        };
      }),
      total,
      q,
    );
  }
}
