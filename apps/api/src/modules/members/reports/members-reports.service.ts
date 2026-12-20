import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { MembersService } from '../members.service';
import { STATUS_LABEL, dateOnlyToString, parseDateOnly } from '../members.shared';
import { BirthdaysQueryDto, CardsQueryDto, ReportQueryDto } from './members-reports.dto';

const DAY = 86_400_000;

/** Hoje no fuso de Brasília, como data UTC à meia-noite. */
export function todayBr(): Date {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  return new Date(`${s}T00:00:00.000Z`);
}

const AGE_GROUPS: [string, number, number][] = [
  ['0–11', 0, 11], ['12–17', 12, 17], ['18–29', 18, 29], ['30–44', 30, 44], ['45–59', 45, 59], ['60+', 60, 200],
];

function ageOn(birth: Date, on: Date): number {
  let a = on.getUTCFullYear() - birth.getUTCFullYear();
  const before =
    on.getUTCMonth() < birth.getUTCMonth() ||
    (on.getUTCMonth() === birth.getUTCMonth() && on.getUTCDate() < birth.getUTCDate());
  if (before) a--;
  return a;
}

@Injectable()
export class MembersReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly members: MembersService,
  ) {}

  // ---------- aniversariantes ----------

  async birthdays(tenantId: string, q: BirthdaysQueryDto) {
    const kind = q.kind ?? 'BIRTH';
    const period = q.period ?? 'week';
    const today = todayBr();
    const col = kind === 'BIRTH' ? 'birthDate' : kind === 'WEDDING' ? 'weddingDate' : 'waterBaptismDate';
    const rows = await this.prisma.member.findMany({
      where: {
        tenantId, archivedAt: null, status: { notIn: ['REMOVED', 'DECEASED'] }, [col]: { not: null },
      } as Prisma.MemberWhereInput,
      select: {
        id: true, fullName: true, socialName: true, phone: true, phoneIsWhatsapp: true, photoKey: true,
        birthDate: true, weddingDate: true, waterBaptismDate: true, status: true,
      },
    });
    const month = q.month && q.month >= 1 && q.month <= 12 ? q.month : today.getUTCMonth() + 1;
    const items = rows
      .flatMap((r) => {
        const d = r[col] as Date;
        const m = d.getUTCMonth();
        let day = d.getUTCDate();
        // 29/02 em ano comum cai em 28/02.
        const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
        const year = today.getUTCFullYear();
        if (m === 1 && day === 29 && !leap(year)) day = 28;
        let next = new Date(Date.UTC(year, m, day));
        if (next.getTime() < today.getTime()) {
          const ny = year + 1;
          next = new Date(Date.UTC(ny, m, m === 1 && day === 29 && !leap(ny) ? 28 : day));
        }
        const daysUntil = Math.round((next.getTime() - today.getTime()) / DAY);
        const inRange =
          period === 'today' ? daysUntil === 0 : period === 'week' ? daysUntil <= 6 : m + 1 === month;
        if (!inRange) return [];
        const thisYear = new Date(Date.UTC(m + 1 > 12 ? year : period === 'month' ? year : next.getUTCFullYear(), m, day));
        const years = (period === 'month' ? thisYear.getUTCFullYear() : next.getUTCFullYear()) - d.getUTCFullYear();
        return [{
          id: r.id, name: r.socialName || r.fullName, fullName: r.fullName, status: r.status,
          date: dateOnlyToString(d), day, month: m + 1, daysUntil: period === 'month' ? (thisYear.getTime() - today.getTime()) / DAY : daysUntil,
          years, phone: r.phone, whatsapp: !!r.phone && r.phoneIsWhatsapp, photoKey: r.photoKey,
        }];
      })
      .sort((a, b) => a.month * 100 + a.day - (b.month * 100 + b.day) || a.name.localeCompare(b.name, 'pt-BR'));
    const out = await Promise.all(
      items.map(async ({ photoKey, ...i }) => ({ ...i, photoUrl: await this.members.photoUrl(photoKey) })),
    );
    return { kind, period, month, today: dateOnlyToString(today), items: out };
  }

  // ---------- relatórios ----------

  async summary(tenantId: string, q: ReportQueryDto) {
    const today = todayBr();
    const to = q.to ? (parseDateOnly(q.to) as Date) : today;
    const from = q.from ? (parseDateOnly(q.from) as Date) : new Date(Date.UTC(to.getUTCFullYear() - 1, to.getUTCMonth(), to.getUTCDate() + 1));
    if (from.getTime() > to.getTime()) throw new BadRequestException('A data inicial deve vir antes da final.');
    const endExclusive = new Date(to.getTime() + DAY);
    const base: Prisma.MemberWhereInput = { tenantId, archivedAt: null, ...(q.branchId ? { branchId: q.branchId } : {}) };

    const all = await this.prisma.member.findMany({
      where: base,
      select: {
        id: true, status: true, sex: true, birthDate: true, branchId: true, createdAt: true,
        membershipDate: true, waterBaptismDate: true, conversionDate: true,
      },
    });
    const branches = await this.prisma.churchBranch.findMany({ where: { tenantId }, select: { id: true, name: true } });
    const bName = new Map(branches.map((b) => [b.id, b.name]));

    const byStatus = Object.entries(STATUS_LABEL).map(([k, label]) => ({
      key: k, label, total: all.filter((m) => m.status === k).length,
    }));
    const byBranchMap = new Map<string, { label: string; total: number; members: number }>();
    for (const m of all) {
      const k = m.branchId ?? '-';
      const cur = byBranchMap.get(k) ?? { label: m.branchId ? (bName.get(m.branchId) ?? 'Filial') : 'Sem filial', total: 0, members: 0 };
      cur.total++;
      if (m.status === 'MEMBER') cur.members++;
      byBranchMap.set(k, cur);
    }
    const byBranch = [...byBranchMap.values()].sort((a, b) => b.total - a.total);

    const active = all.filter((m) => m.status !== 'REMOVED' && m.status !== 'DECEASED');
    const ageSex = [...AGE_GROUPS.map(([label]) => label), 'Sem data'].map((label) => ({ label, male: 0, female: 0, unknown: 0, total: 0 }));
    for (const m of active) {
      let idx = AGE_GROUPS.length;
      if (m.birthDate) {
        const a = ageOn(m.birthDate, today);
        idx = Math.max(0, AGE_GROUPS.findIndex(([, lo, hi]) => a >= lo && a <= hi));
      }
      const row = ageSex[idx];
      row.total++;
      if (m.sex === 'MALE') row.male++;
      else if (m.sex === 'FEMALE') row.female++;
      else row.unknown++;
    }

    const monthKey = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const months: string[] = [];
    for (let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1)); d.getTime() <= to.getTime(); d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
      months.push(monthKey(d));
    }
    const inRange = (d: Date | null) => !!d && d.getTime() >= from.getTime() && d.getTime() < endExclusive.getTime();
    const bucket = (dates: (Date | null)[]) => {
      const c = new Map(months.map((m) => [m, 0]));
      for (const d of dates) if (inRange(d)) c.set(monthKey(d!), (c.get(monthKey(d!)) ?? 0) + 1);
      return months.map((m) => ({ month: m, total: c.get(m) ?? 0 }));
    };
    const newMembers = bucket(all.filter((m) => m.status === 'MEMBER' || m.membershipDate).map((m) => m.membershipDate));
    const baptisms = bucket(all.map((m) => m.waterBaptismDate));

    const visitorsRows = all.filter((m) => inRange(m.createdAt) && m.status !== 'REMOVED');
    const visitorMonths = months.map((month) => {
      const inMonth = visitorsRows.filter((m) => monthKey(m.createdAt) === month);
      return { month, visitors: inMonth.length, converted: inMonth.filter((m) => m.status === 'MEMBER' || m.status === 'ATTENDEE').length };
    });
    const visitorsTotal = visitorMonths.reduce((a, b) => a + b.visitors, 0);
    const convertedTotal = visitorMonths.reduce((a, b) => a + b.converted, 0);

    const [ministryList, links] = await Promise.all([
      this.prisma.ministry.findMany({ where: { tenantId }, select: { id: true, name: true } }),
      this.prisma.memberMinistry.findMany({
        where: { tenantId, leftAt: null, member: base },
        select: { ministryId: true, isLeader: true },
      }),
    ]);
    const ministries = ministryList.map((m) => {
      const mine = links.filter((l) => l.ministryId === m.id);
      return { id: m.id, label: m.name, total: mine.length, leaders: mine.filter((x) => x.isLeader).length };
    });

    return {
      range: { from: dateOnlyToString(from), to: dateOnlyToString(to) },
      totals: { people: all.length, active: active.length },
      byStatus,
      byBranch,
      ageSex,
      newMembers,
      baptisms: { total: baptisms.reduce((a, b) => a + b.total, 0), months: baptisms },
      visitors: {
        total: visitorsTotal, converted: convertedTotal,
        rate: visitorsTotal ? Math.round((convertedTotal / visitorsTotal) * 100) : 0, months: visitorMonths,
      },
      ministries: ministries.sort((a, b) => b.total - a.total),
    };
  }

  // ---------- carteirinhas ----------

  async cards(tenantId: string, q: CardsQueryDto) {
    const ids = q.ids?.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 300);
    if (ids?.some((i) => !/^[0-9a-f-]{36}$/i.test(i))) throw new BadRequestException('Lista de pessoas inválida.');
    const where: Prisma.MemberWhereInput = {
      tenantId, archivedAt: null,
      ...(ids?.length ? { id: { in: ids } } : { status: (q.status as never) ?? 'MEMBER' }),
      ...(q.branchId ? { branchId: q.branchId } : {}),
    };
    const [tenant, rows] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
      this.prisma.member.findMany({
        where, orderBy: { fullName: 'asc' }, take: 300,
        select: {
          id: true, fullName: true, socialName: true, registrationNumber: true, membershipDate: true, status: true,
          photoKey: true, title: { select: { name: true } }, branch: { select: { name: true } },
        },
      }),
    ]);
    return {
      church: { name: tenant?.name ?? '' },
      items: await Promise.all(
        rows.map(async (m) => ({
          id: m.id, name: m.socialName || m.fullName, fullName: m.fullName, registrationNumber: m.registrationNumber,
          title: m.title?.name ?? null, branch: m.branch?.name ?? null, status: m.status,
          membershipDate: dateOnlyToString(m.membershipDate), photoUrl: await this.members.photoUrl(m.photoKey),
        })),
      ),
    };
  }
}
