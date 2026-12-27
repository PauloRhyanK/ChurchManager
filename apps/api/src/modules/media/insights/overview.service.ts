import { Injectable, Logger } from '@nestjs/common';
import type { MediaAlbumStatus, MediaTask, MediaTaskStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthUser } from '../../auth/auth-user';
import { fmtDay } from '../../ledger/core/ledger-dates';
import { ApprovalFlowService } from '../approvals/approval-flow.service';
import type { MediaAlbumDto } from '../photos/album.types';
import { AlbumsService } from '../photos/albums.service';
import { DUE_STATUSES, type DueState, dueState, saoPauloDay } from '../tasks/task-due-state';
import { MediaJobsService } from '../worker/media-jobs.service';
import { ATTENTION_KINDS } from './attention-kinds';
import { overviewAccess } from './overview-access';
import { taskCounters } from './overview-blocks';
import { OPEN_STATUSES } from './task-statuses';

const TASKS_MAX = 8;
const APPROVALS_MAX = 5;
const ALBUMS_MAX = 4;
const LIVE_ALBUMS: MediaAlbumStatus[] = ['OPEN', 'CURATION', 'READY', 'PUBLISHED'];

export type OverviewTaskDto = {
  id: string;
  number: number;
  title: string;
  status: MediaTaskStatus;
  dueDate: string | null;
  dueState: DueState;
  urgent: boolean;
  assignee: { id: string; name: string } | null;
};
export type OverviewDto = {
  generatedAt: string;
  /** Blocos a que a pessoa tem direito e que não carregaram. */
  failed: string[];
  counters: {
    inbox: number | null;
    inboxNeedsInfo: number | null;
    inProduction: number;
    waitingApproval: number;
    late: number;
  } | null;
  upcoming: OverviewTaskDto[] | null;
  mine: { total: number; items: OverviewTaskDto[] } | null;
  toApprove: {
    total: number;
    items: { taskId: string; deliverableId: string; number: number; title: string; version: number; dueAt: Date | null; overdue: boolean }[];
  } | null;
  photos: {
    albums: (Pick<MediaAlbumDto, 'id' | 'title' | 'date' | 'displayState'> & { photoCount: number })[] | null;
    /** Dinheiro das fotos: chega com a etapa 8. */
    month: null;
  } | null;
  uploads: { inReview: number } | null;
  attention: { kind: string; count: number }[] | null;
};

/** Tela inicial da Mídia: só contagens e listas curtas, cada bloco por si. */
@Injectable()
export class MediaOverviewService {
  private readonly logger = new Logger(MediaOverviewService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalFlowService,
    private readonly albums: AlbumsService,
    private readonly jobs: MediaJobsService,
  ) {}

  async get(user: AuthUser, now: Date = new Date()): Promise<OverviewDto> {
    const { tenantId } = user;
    const access = overviewAccess(user);
    const failed: string[] = [];
    /** Bloco sem direito nem consulta; o que falha vem `null`, com o nome em `failed`. */
    const block = async <T>(name: string, allowed: boolean, load: () => Promise<T>): Promise<T | null> => {
      if (!allowed) return null;
      try {
        return await load();
      } catch (error) {
        this.logger.error(`Visão geral: bloco ${name} não carregou (tenant ${tenantId}): ${error}`);
        failed.push(name);
        return null;
      }
    };
    const [counters, upcoming, mine, toApprove, albums, uploads, attention] = await Promise.all([
      block('counters', access.team, () => this.counters(tenantId, access.coordination, now)),
      block('upcoming', access.team, () =>
        this.tasks({ tenantId, status: { in: DUE_STATUSES }, dueDate: { not: null } }, now),
      ),
      block('mine', access.production, () => this.mine(user, now)),
      block('toApprove', access.production, () => this.toApprove(user, now)),
      block('photos.albums', access.photos, () => this.recentAlbums(user)),
      block('uploads', access.team, async () => ({
        inReview: await this.prisma.mediaAsset.count({ where: { tenantId, source: 'UPLOAD_LINK', status: 'IN_REVIEW' } }),
      })),
      block('attention', access.coordination, () => this.attention(tenantId, now)),
    ]);
    return {
      generatedAt: now.toISOString(),
      failed,
      counters,
      upcoming,
      mine,
      toApprove,
      photos: access.photos ? { albums, month: null } : null,
      uploads,
      attention,
    };
  }

  private async counters(tenantId: string, coordination: boolean, now: Date): Promise<NonNullable<OverviewDto['counters']>> {
    const requests = (status: 'RECEIVED' | 'NEEDS_INFO') =>
      coordination ? this.prisma.mediaRequest.count({ where: { tenantId, status } }) : null;
    const [inbox, inboxNeedsInfo, rows] = await Promise.all([
      requests('RECEIVED'),
      requests('NEEDS_INFO'),
      this.prisma.mediaTask.findMany({
        where: { tenantId, status: { in: DUE_STATUSES } },
        select: { status: true, dueDate: true },
      }),
    ]);
    return { inbox, inboxNeedsInfo, ...taskCounters(rows, now) };
  }

  private async mine(user: AuthUser, now: Date): Promise<NonNullable<OverviewDto['mine']>> {
    const where = { tenantId: user.tenantId, assigneeId: user.userId, status: { in: OPEN_STATUSES } };
    const [total, items] = await Promise.all([this.prisma.mediaTask.count({ where }), this.tasks(where, now)]);
    return { total, items };
  }

  private async toApprove(user: AuthUser, now: Date): Promise<NonNullable<OverviewDto['toApprove']>> {
    const pending = await this.approvals.pending(user, now);
    return {
      total: pending.length,
      items: pending.slice(0, APPROVALS_MAX).map((p) => ({
        taskId: p.task.id,
        deliverableId: p.deliverableId,
        number: p.task.number,
        title: p.task.title,
        version: p.version,
        dueAt: p.dueAt,
        overdue: p.overdue,
      })),
    };
  }

  private async recentAlbums(user: AuthUser): Promise<NonNullable<OverviewDto['photos']>['albums']> {
    const { items } = await this.albums.list(user, { page: 1, limit: ALBUMS_MAX, status: LIVE_ALBUMS });
    return items.map((a) => ({
      id: a.id,
      title: a.title,
      date: a.date,
      displayState: a.displayState,
      photoCount: a.counts.photos,
    }));
  }

  private async attention(tenantId: string, now: Date): Promise<{ kind: string; count: number }[]> {
    const from = { prisma: this.prisma, jobs: this.jobs };
    const all = await Promise.all(
      ATTENTION_KINDS.map(async ({ kind, count }) => ({ kind, count: await count(from, tenantId, now) })),
    );
    return all.filter((a) => a.count > 0);
  }

  /** Até 8 demandas, pelo prazo; as sem prazo no fim. */
  private async tasks(where: Prisma.MediaTaskWhereInput & { tenantId: string }, now: Date): Promise<OverviewTaskDto[]> {
    const rows = await this.prisma.mediaTask.findMany({
      where,
      orderBy: [{ dueDate: 'asc' }, { number: 'asc' }],
      take: TASKS_MAX,
    });
    const ids = [...new Set(rows.map((t) => t.assigneeId).filter((id): id is string => id !== null))];
    const people = ids.length
      ? await this.prisma.adminUser.findMany({
          where: { tenantId: where.tenantId, id: { in: ids } },
          select: { id: true, name: true, email: true },
        })
      : [];
    const today = saoPauloDay(now);
    return rows.map((t: MediaTask) => {
      const person = people.find((p) => p.id === t.assigneeId);
      return {
        id: t.id,
        number: t.number,
        title: t.title,
        status: t.status,
        dueDate: fmtDay(t.dueDate),
        dueState: dueState(t.dueDate, t.status, today),
        urgent: t.urgent,
        assignee: person ? { id: person.id, name: person.name?.trim() || person.email } : null,
      };
    });
  }
}
