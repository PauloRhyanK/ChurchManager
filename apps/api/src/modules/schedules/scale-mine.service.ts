import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { ScaleVolunteeringStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateBlockDto, DeclineDto } from './dto/schedules.dto';
import { ScaleHistoryService } from './scale-history.service';
import { ScaleSettingsService } from './scale-settings.service';
import { ScaleVolunteersService } from './scale-volunteers.service';
import { SLOT_TAKEN, assertSlotHasRoom, localParts, memberDisplayName, notFound, startOfLocalDay } from './schedules.shared';

const S = ScaleVolunteeringStatus;

/** "Minhas escalas": o usuário logado só enxerga e altera o que é da própria ficha (`AdminUser.memberId`). */
@Injectable()
export class ScaleMineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: ScaleSettingsService,
    private readonly history: ScaleHistoryService,
    private readonly volunteers: ScaleVolunteersService,
  ) {}

  async memberOf(tenantId: string, userId: string) {
    const user = await this.prisma.adminUser.findFirst({ where: { id: userId, tenantId }, select: { memberId: true } });
    if (!user?.memberId) return null;
    return this.prisma.member.findFirst({
      where: { id: user.memberId, tenantId, archivedAt: null },
      select: { id: true, fullName: true, socialName: true },
    });
  }

  async requireMember(tenantId: string, userId: string) {
    const m = await this.memberOf(tenantId, userId);
    if (!m) throw new ForbiddenException('Seu usuário ainda não está ligado a uma ficha de pessoa.');
    return m;
  }

  async mine(tenantId: string, userId: string) {
    const member = await this.memberOf(tenantId, userId);
    if (!member) return { linked: false as const };
    const today = startOfLocalDay(localParts(new Date()).date);
    const [vols, availability, blocks] = await Promise.all([
      this.prisma.scaleVolunteering.findMany({
        where: { tenantId, memberId: member.id, status: { not: S.NOT_NOTIFIED }, event: { startsAt: { gte: today } } },
        orderBy: { event: { startsAt: 'asc' } },
        include: {
          event: { select: { name: true, startsAt: true, endsAt: true, location: true } },
          role: { select: { name: true, instructions: true } },
          schedule: { select: { ministryId: true } },
        },
      }),
      this.prisma.scaleAvailability.findMany({ where: { tenantId, memberId: member.id } }),
      this.prisma.scaleBlock.findMany({ where: { tenantId, memberId: member.id, endsAt: { gte: new Date() } }, orderBy: { startsAt: 'asc' } }),
    ]);
    const ministries = await this.prisma.ministry.findMany({
      where: { tenantId, id: { in: [...new Set(vols.map((v) => v.schedule.ministryId))] } },
      select: { id: true, name: true },
    });
    const mName = new Map(ministries.map((m) => [m.id, m.name]));
    const items = [];
    for (const v of vols) {
      const settings = await this.settings.resolve(tenantId, v.schedule.ministryId);
      const p = localParts(v.event.startsAt);
      const daysLeft = (v.event.startsAt.getTime() - Date.now()) / 86400000;
      items.push({
        id: v.id,
        status: v.status,
        eventName: v.event.name,
        date: p.date,
        time: p.time,
        startsAt: v.event.startsAt,
        location: v.event.location,
        ministryName: mName.get(v.schedule.ministryId) ?? '',
        roleName: v.role.name,
        instructions: v.role.instructions,
        canConfirm: v.status === S.PENDING || v.status === S.DECLINED,
        canDecline: v.status === S.PENDING || (v.status === S.CONFIRMED && settings.swapAllowed && daysLeft >= settings.swapDeadlineDays),
        canSwap: (v.status === S.PENDING || v.status === S.CONFIRMED) && settings.swapAllowed && daysLeft >= settings.swapDeadlineDays,
        declineHint:
          v.status === S.CONFIRMED && !(settings.swapAllowed && daysLeft >= settings.swapDeadlineDays)
            ? 'O prazo para desistir já passou. Fale com o líder.'
            : null,
      });
    }
    return {
      linked: true as const,
      member: { id: member.id, name: memberDisplayName(member) },
      items,
      availability: availability.map((a) => ({ weekday: a.weekday, period: a.period })),
      blocks: blocks.map((b) => this.volunteers.blockView(b)),
    };
  }

  private async ownVolunteering(tenantId: string, memberId: string, id: string) {
    const v = await this.prisma.scaleVolunteering.findFirst({
      where: { id, tenantId, memberId },
      include: { event: true, role: { select: { name: true } }, schedule: { select: { ministryId: true } } },
    });
    if (!v) notFound('Escala');
    if (v.event.startsAt < new Date()) throw new BadRequestException('Este evento já aconteceu.');
    return v;
  }

  async confirm(tenantId: string, userId: string, id: string) {
    const member = await this.requireMember(tenantId, userId);
    const v = await this.ownVolunteering(tenantId, member.id, id);
    if (v.status !== S.PENDING && v.status !== S.DECLINED) throw new BadRequestException('Esta escala não está aguardando confirmação.');
    await this.prisma.$transaction(async (tx) => {
      if (v.status === S.DECLINED) await assertSlotHasRoom(tx, v.slotId, SLOT_TAKEN);
      await tx.scaleVolunteering.update({ where: { id }, data: { status: S.CONFIRMED, respondedAt: new Date(), declineReason: null } });
    });
    await this.history.add(tenantId, v.eventId, { id: userId }, 'CONFIRMED', `${memberDisplayName(member)} confirmou presença (${v.role.name}).`);
    return { ok: true };
  }

  async decline(tenantId: string, userId: string, id: string, dto: DeclineDto) {
    const member = await this.requireMember(tenantId, userId);
    const v = await this.ownVolunteering(tenantId, member.id, id);
    if (v.status !== S.PENDING && v.status !== S.CONFIRMED) throw new BadRequestException('Não é possível recusar esta escala.');
    if (v.status === S.CONFIRMED) {
      const settings = await this.settings.resolve(tenantId, v.schedule.ministryId);
      const daysLeft = (v.event.startsAt.getTime() - Date.now()) / 86400000;
      if (!settings.swapAllowed || daysLeft < settings.swapDeadlineDays) {
        throw new BadRequestException('Não é possível desistir agora. Fale com o seu líder.');
      }
    }
    await this.prisma.scaleVolunteering.update({
      where: { id },
      data: { status: S.DECLINED, respondedAt: new Date(), declineReason: dto.reason ?? null },
    });
    await this.history.add(tenantId, v.eventId, { id: userId }, 'DECLINED', `${memberDisplayName(member)} recusou a escala (${v.role.name})${dto.reason ? `: ${dto.reason}` : '.'}`);
    return { ok: true };
  }

  async addBlock(tenantId: string, userId: string, dto: CreateBlockDto) {
    const member = await this.requireMember(tenantId, userId);
    return this.volunteers.addBlock(tenantId, member.id, dto, true);
  }

  async removeBlock(tenantId: string, userId: string, blockId: string) {
    const member = await this.requireMember(tenantId, userId);
    return this.volunteers.removeBlock(tenantId, member.id, blockId);
  }

  async saveAvailability(tenantId: string, userId: string, items: { weekday: number; period: 'MORNING' | 'AFTERNOON' | 'EVENING' }[]) {
    const member = await this.requireMember(tenantId, userId);
    return this.volunteers.replaceAvailability(tenantId, member.id, items);
  }
}
