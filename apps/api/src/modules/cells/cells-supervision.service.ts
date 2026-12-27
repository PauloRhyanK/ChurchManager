import { BadRequestException, Injectable } from '@nestjs/common';
import { CellStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../auth/auth-user';
import { CellsCommonService } from './cells-common.service';
import { CellsPlanningService } from './cells-planning.service';
import { CellsScopeService } from './cells-scope.service';
import { addDays, dayStr, overdueInfo, todayBr, toDay, weekdayOf } from './cells.shared';
import { SupervisionQueryDto } from './dto/cells-extra.dto';

type Agg = { cells: number; meetings: number; present: number; visitors: number; decisions: number; overdue: number; participants: number };
const empty = (): Agg => ({ cells: 0, meetings: 0, present: 0, visitors: 0, decisions: 0, overdue: 0, participants: 0 });
const avg = (n: number, d: number) => (d ? Math.round((n / d) * 10) / 10 : 0);

/** Indicadores por rede/supervisão. */
@Injectable()
export class CellsSupervisionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: CellsScopeService,
    private readonly common: CellsCommonService,
    private readonly planning: CellsPlanningService,
  ) {}

  async indicators(user: AuthUser, q: SupervisionQueryDto) {
    const tenantId = user.tenantId;
    const sc = await this.scope.of(user);
    const to = q.to ?? todayBr();
    const from = q.from ?? addDays(to, -89);
    if (from > to) throw new BadRequestException('A data inicial não pode ser maior que a final.');
    if (toDay(to).getTime() - toDay(from).getTime() > 400 * 86_400_000) throw new BadRequestException('Escolha um período de até 400 dias.');

    const nodes = await this.prisma.cellNode.findMany({ where: { tenantId }, select: { id: true, name: true, parentId: true } });
    const byNode = new Map(nodes.map((n) => [n.id, n]));
    const subtree = q.nodeId ? await this.planning.nodeSubtree(tenantId, q.nodeId) : null;
    const cells = await this.prisma.cell.findMany({
      where: {
        tenantId,
        ...(subtree ? { nodeId: { in: subtree } } : {}),
        ...(sc.all ? {} : { id: { in: sc.ledCellIds } }),
      },
      include: { leaders: true },
    });
    const ids = cells.map((c) => c.id);
    const active = cells.filter((c) => c.status === CellStatus.ACTIVE);

    const [meetings, participants, recesses, lastReports, lastMeetings, children] = await Promise.all([
      this.prisma.cellMeeting.findMany({
        where: { tenantId, cellId: { in: ids }, date: { gte: toDay(from), lte: toDay(to) } },
        include: { attendances: { select: { present: true, isVisitor: true } } },
      }),
      this.prisma.cellParticipant.findMany({ where: { tenantId, cellId: { in: ids } }, select: { cellId: true, joinedAt: true, leftAt: true } }),
      this.prisma.cellRecess.findMany({
        where: { tenantId, OR: [{ cellId: null }, { cellId: { in: ids } }], endDate: { gte: toDay(addDays(todayBr(), -45)) } },
      }),
      this.prisma.cellMeeting.groupBy({ by: ['cellId'], where: { tenantId, cellId: { in: ids } }, _max: { date: true } }),
      this.prisma.cellMeeting.groupBy({ by: ['cellId'], where: { tenantId, cellId: { in: ids }, canceled: false }, _max: { date: true } }),
      this.prisma.cell.count({
        where: { tenantId, originCellId: { in: ids }, createdAt: { gte: toDay(from), lte: new Date(`${to}T23:59:59.999Z`) } },
      }),
    ]);

    // "Não houve reunião" também é relatório entregue.
    const reportBy = new Map(lastReports.map((l) => [l.cellId, dayStr(l._max.date)]));
    const lastBy = new Map(lastMeetings.map((l) => [l.cellId, dayStr(l._max.date)]));
    const path = (nodeId: string | null) => {
      const out: string[] = [];
      let cur = nodeId ? byNode.get(nodeId) : undefined;
      for (let i = 0; cur && i < 10; i++) {
        out.unshift(cur.name);
        cur = cur.parentId ? byNode.get(cur.parentId) : undefined;
      }
      return out;
    };
    // Grupo da quebra por rede/supervisão: o filho direto do nó escolhido (ou a raiz) em cujo ramo a célula está.
    const groupOf = (nodeId: string | null): { id: string; name: string } | null => {
      let cur = nodeId ? byNode.get(nodeId) : undefined;
      let last = cur;
      for (let i = 0; cur && i < 10; i++) {
        if (cur.parentId === (q.nodeId ?? null)) return { id: cur.id, name: cur.name };
        last = cur;
        cur = cur.parentId ? byNode.get(cur.parentId) : undefined;
      }
      if (q.nodeId && nodeId === q.nodeId) return { id: q.nodeId, name: byNode.get(q.nodeId)?.name ?? 'Esta supervisão' };
      return last ? { id: last.id, name: last.name } : null;
    };

    const leaderNames = await this.common.memberMap(tenantId, cells.flatMap((c) => c.leaders.map((l) => l.memberId)));
    const total = empty();
    const perCell = new Map<string, Agg>();
    const perGroup = new Map<string, Agg & { name: string }>();
    const series = new Map<string, { weekStart: string; meetings: number; present: number; visitors: number; decisions: number }>();

    const grow = (c: (typeof cells)[number]) => {
      const a = perCell.get(c.id) ?? empty();
      perCell.set(c.id, a);
      return a;
    };
    const groupAgg = (c: (typeof cells)[number]) => {
      const g = groupOf(c.nodeId) ?? { id: 'none', name: 'Sem supervisão' };
      const cur = perGroup.get(g.id) ?? { ...empty(), name: g.name };
      perGroup.set(g.id, cur);
      return cur;
    };
    const cellById = new Map(cells.map((c) => [c.id, c]));

    for (const c of active) {
      const a = grow(c);
      a.cells = 1;
      const rs = recesses.filter((r) => r.cellId === null || r.cellId === c.id).map((r) => ({ start: dayStr(r.startDate) as string, end: dayStr(r.endDate) as string }));
      const info = overdueInfo(c, reportBy.get(c.id) ?? null, rs);
      a.overdue = info.overdue ? 1 : 0;
      a.participants = participants.filter((p) => p.cellId === c.id && !p.leftAt).length;
    }
    for (const m of meetings) {
      const c = cellById.get(m.cellId);
      if (!c || m.canceled) continue;
      const present = m.attendances.filter((x) => x.present && !x.isVisitor).length;
      const visitors = m.attendances.filter((x) => x.isVisitor).length;
      const a = grow(c);
      a.meetings += 1;
      a.present += present;
      a.visitors += visitors;
      a.decisions += m.decisionsCount;
      const d = dayStr(m.date) as string;
      const weekStart = addDays(d, -((weekdayOf(d) + 6) % 7));
      const s = series.get(weekStart) ?? { weekStart, meetings: 0, present: 0, visitors: 0, decisions: 0 };
      s.meetings += 1;
      s.present += present;
      s.visitors += visitors;
      s.decisions += m.decisionsCount;
      series.set(weekStart, s);
    }
    for (const [id, a] of perCell) {
      const c = cellById.get(id);
      if (!c) continue;
      const g = groupAgg(c);
      if (c.status === CellStatus.ACTIVE) {
        g.cells += a.cells;
        g.overdue += a.overdue;
        g.participants += a.participants;
        total.cells += a.cells;
        total.overdue += a.overdue;
        total.participants += a.participants;
      }
      g.meetings += a.meetings;
      g.present += a.present;
      g.visitors += a.visitors;
      g.decisions += a.decisions;
      total.meetings += a.meetings;
      total.present += a.present;
      total.visitors += a.visitors;
      total.decisions += a.decisions;
    }

    // Crescimento: participantes ativos no fim do período contra o início.
    const insideAt = (p: { joinedAt: Date; leftAt: Date | null }, day: string) =>
      (dayStr(p.joinedAt) as string) <= day && (!p.leftAt || (dayStr(p.leftAt) as string) > day);
    const activeIds = new Set(active.map((c) => c.id));
    const scoped = participants.filter((p) => activeIds.has(p.cellId));
    const atStart = scoped.filter((p) => insideAt(p, from)).length;
    const atEnd = scoped.filter((p) => insideAt(p, to)).length;

    return {
      from,
      to,
      nodeId: q.nodeId ?? null,
      canManage: sc.all,
      totals: {
        activeCells: total.cells,
        closedCells: cells.length - active.length,
        meetingsHeld: total.meetings,
        averageAttendance: avg(total.present, total.meetings),
        visitors: total.visitors,
        decisions: total.decisions,
        overdueReports: total.overdue,
        multiplications: children,
        participants: total.participants,
        participantsAtStart: atStart,
        participantsAtEnd: atEnd,
        growthPercent: atStart ? Math.round(((atEnd - atStart) / atStart) * 1000) / 10 : null,
      },
      groups: [...perGroup.entries()]
        .map(([id, g]) => ({
          id,
          name: g.name,
          cells: g.cells,
          participants: g.participants,
          meetings: g.meetings,
          averageAttendance: avg(g.present, g.meetings),
          visitors: g.visitors,
          decisions: g.decisions,
          overdue: g.overdue,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
      series: [...series.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart)).map((s) => ({
        weekStart: s.weekStart,
        meetings: s.meetings,
        averageAttendance: avg(s.present, s.meetings),
        visitors: s.visitors,
        decisions: s.decisions,
      })),
      cells: active
        .map((c) => {
          const a = perCell.get(c.id) ?? empty();
          const leader = c.leaders.find((l) => l.role === 'LEADER');
          return {
            id: c.id,
            name: c.name,
            nodePath: path(c.nodeId),
            leader: leader ? (leaderNames.get(leader.memberId)?.name ?? null) : null,
            participants: a.participants,
            meetings: a.meetings,
            averageAttendance: avg(a.present, a.meetings),
            visitors: a.visitors,
            decisions: a.decisions,
            overdue: a.overdue > 0,
            lastMeetingDate: lastBy.get(c.id) ?? null,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    };
  }
}
