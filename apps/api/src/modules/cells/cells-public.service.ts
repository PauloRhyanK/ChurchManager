import { Injectable, NotFoundException } from '@nestjs/common';
import { CellStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantsService } from '../tenants/tenants.service';
import { CellsCommonService } from './cells-common.service';
import { WEEKDAY_LABEL } from './cells.shared';
import { PublicCellsQueryDto } from './dto/cells-extra.dto';

const KIND_LABEL: Record<string, string> = {
  MIXED: 'Mista', MEN: 'Homens', WOMEN: 'Mulheres', COUPLES: 'Casais', YOUTH: 'Jovens',
  TEENS: 'Adolescentes', KIDS: 'Crianças', SENIORS: 'Melhor idade', OTHER: 'Outro',
};
const FREQ_LABEL: Record<string, string> = { WEEKLY: 'Toda semana', BIWEEKLY: 'A cada 15 dias', MONTHLY: 'Uma vez por mês' };

/** Coordenada aproximada (~1 km): nunca o ponto exato da casa. */
const approx = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);

/** Buscador público de células: só células ativas marcadas como públicas e só dados públicos. */
@Injectable()
export class CellsPublicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenants: TenantsService,
    private readonly common: CellsCommonService,
  ) {}

  private async view(tenantId: string, rows: Array<Prisma.CellGetPayload<{ include: { leaders: true } }>>) {
    const wanted = rows.filter((r) => r.publicLeaderContact).map((r) => r.leaders.find((l) => l.role === 'LEADER')?.memberId);
    const people = await this.common.memberMap(tenantId, wanted);
    return rows.map((c) => {
      const leaderId = c.publicLeaderContact ? c.leaders.find((l) => l.role === 'LEADER')?.memberId : null;
      const leader = leaderId ? people.get(leaderId) : null;
      return {
        id: c.id,
        name: c.name,
        kind: c.kind,
        kindLabel: KIND_LABEL[c.kind] ?? c.kind,
        description: c.description,
        weekday: c.weekday,
        weekdayLabel: c.weekday === null ? null : WEEKDAY_LABEL[c.weekday],
        startsAt: c.startsAt,
        endsAt: c.endsAt,
        frequency: c.frequency,
        frequencyLabel: FREQ_LABEL[c.frequency] ?? c.frequency,
        isOnline: c.isOnline,
        district: c.isOnline ? null : c.district,
        city: c.isOnline ? null : c.city,
        state: c.isOnline ? null : c.state,
        latitude: c.isOnline ? null : approx(c.latitude),
        longitude: c.isOnline ? null : approx(c.longitude),
        contact: leader ? { name: leader.name, phone: leader.phone, phoneIsWhatsapp: leader.phoneIsWhatsapp } : null,
      };
    });
  }

  async list(slug: string, q: PublicCellsQueryDto) {
    const tenant = await this.tenants.findBySlugOrThrow(slug);
    const and: Prisma.CellWhereInput[] = [];
    if (q.q) and.push({ OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { district: { contains: q.q, mode: 'insensitive' } }, { city: { contains: q.q, mode: 'insensitive' } }] });
    if (q.weekday !== undefined) and.push({ weekday: q.weekday });
    if (q.city) and.push({ city: { equals: q.city, mode: 'insensitive' } });
    if (q.district) and.push({ district: { contains: q.district, mode: 'insensitive' } });
    if (q.online !== undefined) and.push({ isOnline: q.online });
    const rows = await this.prisma.cell.findMany({
      where: { tenantId: tenant.id, status: CellStatus.ACTIVE, isPublic: true, AND: and },
      include: { leaders: true },
      orderBy: [{ weekday: 'asc' }, { name: 'asc' }],
      take: 300,
    });
    return { items: await this.view(tenant.id, rows) };
  }

  async get(slug: string, id: string) {
    const tenant = await this.tenants.findBySlugOrThrow(slug);
    const row = await this.prisma.cell.findFirst({
      where: { id, tenantId: tenant.id, status: CellStatus.ACTIVE, isPublic: true },
      include: { leaders: true },
    });
    if (!row) throw new NotFoundException('Célula não encontrada.');
    return (await this.view(tenant.id, [row]))[0];
  }
}
