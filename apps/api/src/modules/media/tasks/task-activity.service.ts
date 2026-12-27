import { Injectable } from '@nestjs/common';
import type { MediaTaskComment, MediaTaskEvent, MediaTaskStatus, Prisma } from '@prisma/client';
import { type Paged, type PageQueryDto, pageArgs, toPaged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthUser } from '../../auth/auth-user';
import { mediaAccess } from '../access/media-access';
import { TasksReadService } from './tasks-read.service';

export type TaskActivityItemDto = {
  type: 'COMMENT' | 'EVENT';
  id: string;
  authorName: string;
  body?: string;
  kind?: string;
  fromStatus?: MediaTaskStatus | null;
  toStatus?: MediaTaskStatus | null;
  meta?: Prisma.JsonValue;
  createdAt: string;
  canDelete: boolean;
};

/** Conversa e histórico da demanda numa linha do tempo só. */
@Injectable()
export class TaskActivityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly read: TasksReadService,
  ) {}

  /** Mais recente primeiro. Lê as primeiras `page * limit` linhas de cada lado, junta e corta a página. */
  async activity(user: AuthUser, taskId: string, q: PageQueryDto): Promise<Paged<TaskActivityItemDto>> {
    await this.read.findVisibleOrThrow(user, taskId);
    const { skip, take } = pageArgs(q);
    const where = { tenantId: user.tenantId, taskId };
    const page = { where, orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }], take: skip + take };
    const [comments, events, commentTotal, eventTotal] = await Promise.all([
      this.prisma.mediaTaskComment.findMany(page),
      this.prisma.mediaTaskEvent.findMany(page),
      this.prisma.mediaTaskComment.count({ where }),
      this.prisma.mediaTaskEvent.count({ where }),
    ]);
    const items = [...comments.map((c) => this.fromComment(user, c)), ...events.map(fromEvent)]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .slice(skip, skip + take);
    return toPaged(items, commentTotal + eventTotal, q);
  }

  /** Apaga quem escreveu ou a coordenação. */
  private fromComment(user: AuthUser, c: MediaTaskComment): TaskActivityItemDto {
    return {
      type: 'COMMENT',
      id: c.id,
      authorName: c.authorName,
      body: c.body,
      createdAt: c.createdAt.toISOString(),
      canDelete: c.authorId === user.userId || mediaAccess(user).isAdmin,
    };
  }
}

function fromEvent(e: MediaTaskEvent): TaskActivityItemDto {
  return {
    type: 'EVENT',
    id: e.id,
    authorName: e.actorName ?? 'Sistema',
    kind: e.kind,
    fromStatus: e.fromStatus,
    toStatus: e.toStatus,
    meta: e.meta,
    createdAt: e.createdAt.toISOString(),
    canDelete: false,
  };
}
