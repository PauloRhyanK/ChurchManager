import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { MediaTeamService } from '../settings/media-team.service';
import { dueState, saoPauloDay } from '../tasks/task-due-state';
import { approvalsBlock, type DeliverableRow, responseTimeIn, roundsOf } from './approvals-insights';
import { brDay } from './br-time';
import type { InsightsQueryDto } from './insights-query.dto';
import { monthsOf, type Range, resolvePeriod } from './period';
import { requestsBlock, triageTime } from './requests-insights';
import { OPEN_STATUSES } from './task-statuses';
import { type DeliveredRow, leadTimeOf, onTimeOf, productionTimeOf, tasksBlock } from './tasks-insights';

const DAY_MS = 86_400_000;
/** Aprovada há mais que isto e ainda não publicada. */
const UNPUBLISHED_DAYS = 7;

/**
 * Indicadores da coordenação. O banco só filtra por igreja e período; a conta é das funções puras,
 * com o dia e o mês de Brasília. "Entregue" quer dizer aprovada.
 */
@Injectable()
export class MediaInsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly team: MediaTeamService,
  ) {}

  async requests(tenantId: string, q: InsightsQueryDto, now: Date = new Date()) {
    const { period, previous, range, previousRange } = resolvePeriod(q, brDay(now));
    const [rows, before] = await Promise.all([
      this.prisma.mediaRequest.findMany({
        where: { tenantId, createdAt: range },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          origin: true,
          status: true,
          urgent: true,
          ministryId: true,
          ministryOther: true,
          createdAt: true,
          triagedAt: true,
          items: { select: { pieceTypeId: true, pieceTypeName: true } },
        },
      }),
      previousRange &&
        this.prisma.mediaRequest.findMany({
          where: { tenantId, createdAt: previousRange },
          select: { createdAt: true, triagedAt: true },
        }),
    ]);
    const ministries = await this.prisma.ministry.findMany({
      where: { tenantId, id: { in: distinct(rows.map((r) => r.ministryId)) } },
      select: { id: true, name: true },
    });
    const body = requestsBlock(rows, new Map(ministries.map((m) => [m.id, m.name])), monthsOf(period));
    return {
      period,
      previous,
      ...body,
      received: { ...body.received, ...(before ? { previous: before.length } : {}) },
      triageTime: { ...body.triageTime, ...(before ? { previousAvgDays: triageTime(before).avgDays } : {}) },
    };
  }

  async tasks(tenantId: string, q: InsightsQueryDto, now: Date = new Date()) {
    const { period, previous, range, previousRange } = resolvePeriod(q, brDay(now));
    const [delivered, before, moves, published, canceled, created, open, team] = await Promise.all([
      this.delivered(tenantId, range),
      previousRange && this.delivered(tenantId, previousRange),
      this.prisma.mediaTaskEvent.findMany({
        where: { tenantId, toStatus: { not: null }, task: { tenantId, approvedAt: range } },
        select: { taskId: true, fromStatus: true, toStatus: true, createdAt: true },
      }),
      this.prisma.mediaTask.count({ where: { tenantId, publishedAt: range } }),
      this.prisma.mediaTask.count({ where: { tenantId, canceledAt: range } }),
      this.prisma.mediaTask.findMany({ where: { tenantId, createdAt: range }, select: { createdAt: true } }),
      this.prisma.mediaTask.findMany({
        where: { tenantId, status: { in: OPEN_STATUSES } },
        select: { status: true, dueDate: true, assigneeId: true, approvedAt: true },
      }),
      this.team.list(tenantId),
    ]);
    const today = saoPauloDay(now);
    const openRows = open.map((t) => ({ assigneeId: t.assigneeId, late: dueState(t.dueDate, t.status, today) === 'LATE' }));
    const left = distinct([...open, ...delivered].map((t) => t.assigneeId)).filter((id) => !team.some((m) => m.id === id));
    const [pieceTypes, former] = await Promise.all([
      this.prisma.mediaPieceType.findMany({
        where: { tenantId, id: { in: distinct(delivered.map((t) => t.pieceTypeId)) } },
        select: { id: true, name: true },
      }),
      this.prisma.adminUser.findMany({ where: { tenantId, id: { in: left } }, select: { id: true, name: true, email: true } }),
    ]);
    const nameOf = (id: string) => {
      const user = former.find((u) => u.id === id);
      return user?.name?.trim() || user?.email || 'Pessoa removida';
    };
    const body = tasksBlock({
      delivered,
      moves,
      pieceTypes: new Map(pieceTypes.map((p) => [p.id, p.name])),
      people: [...team.map(({ id, name }) => ({ id, name })), ...left.map((id) => ({ id, name: nameOf(id) }))],
      open: openRows,
      months: monthsOf(period),
      createdAt: created.map((t) => t.createdAt),
    });
    const staleSince = new Date(now.getTime() - UNPUBLISHED_DAYS * DAY_MS);
    return {
      period,
      previous,
      ...body,
      delivered: { ...body.delivered, ...(before ? { previous: before.length } : {}) },
      leadTime: { ...body.leadTime, ...(before ? { previousAvgDays: leadTimeOf(before).avgDays } : {}) },
      productionTime: { ...body.productionTime, ...(before ? { previousAvgDays: productionTimeOf(before).avgDays } : {}) },
      onTime: { ...body.onTime, ...(before ? { previousRate: onTimeOf(before).rate } : {}) },
      published,
      canceled,
      openNow: {
        total: open.length,
        late: openRows.filter((t) => t.late).length,
        approvedNotPublished: open.filter((t) => t.status === 'APPROVED' && t.approvedAt && t.approvedAt < staleSince).length,
      },
    };
  }

  async approvals(tenantId: string, q: InsightsQueryDto, now: Date = new Date()) {
    const { period, previous, range, previousRange } = resolvePeriod(q, brDay(now));
    const [current, before] = await Promise.all([
      this.approvalRows(tenantId, range),
      previousRange && this.approvalRows(tenantId, previousRange),
    ]);
    const body = approvalsBlock({ ...current, range });
    return {
      period,
      previous,
      ...body,
      rounds: { ...body.rounds, ...(before ? { previousAvg: roundsOf(before.rounds).avg } : {}) },
      versionsSent: { ...body.versionsSent, ...(before ? { previous: before.versionsSent } : {}) },
      responseTime: {
        ...body.responseTime,
        ...(before && previousRange ? { previousAvgDays: responseTimeIn(before.deliverables, previousRange).avgDays } : {}),
      },
    };
  }

  private async approvalRows(
    tenantId: string,
    range: Range,
  ): Promise<{ rounds: number[]; versionsSent: number; deliverables: DeliverableRow[] }> {
    const [tasks, versionsSent, deliverables] = await Promise.all([
      this.prisma.mediaTask.findMany({ where: { tenantId, approvedAt: range }, select: { approvalRound: true } }),
      this.prisma.mediaDeliverable.count({ where: { tenantId, sentForApprovalAt: range } }),
      this.prisma.mediaDeliverable.findMany({
        where: { tenantId, steps: { some: { tenantId, status: 'DECIDED', decidedAt: range } } },
        select: {
          sentForApprovalAt: true,
          steps: {
            select: {
              stepOrder: true,
              approverType: true,
              status: true,
              decision: true,
              dueAt: true,
              decidedAt: true,
              decidedOnBehalf: true,
            },
          },
        },
      }),
    ]);
    return { rounds: tasks.map((t) => t.approvalRound), versionsSent, deliverables };
  }

  private async delivered(tenantId: string, range: Range): Promise<DeliveredRow[]> {
    const select = {
      id: true,
      createdAt: true,
      startedAt: true,
      approvedAt: true,
      dueDate: true,
      approvalRound: true,
      pieceTypeId: true,
      assigneeId: true,
      request: { select: { createdAt: true } },
    } satisfies Prisma.MediaTaskSelect;
    const rows = await this.prisma.mediaTask.findMany({ where: { tenantId, approvedAt: range }, select });
    return rows.map(({ request, approvedAt, ...t }) => ({
      ...t,
      approvedAt: approvedAt!,
      requestCreatedAt: request?.createdAt ?? null,
    }));
  }
}

const distinct = (ids: (string | null)[]) => [...new Set(ids.filter((id): id is string => id !== null))];
