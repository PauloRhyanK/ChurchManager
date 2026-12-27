import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ScaleVolunteeringStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PublicRespondDto } from './dto/schedules-ops.dto';
import { ScaleHistoryService } from './scale-history.service';
import { ScaleSettingsService } from './scale-settings.service';
import { hashScaleToken } from './scale-tokens.service';
import { SLOT_TAKEN, assertSlotHasRoom, localParts, memberDisplayName } from './schedules.shared';

const S = ScaleVolunteeringStatus;
const INVALID = 'Link inválido ou expirado. Peça um novo ao líder do seu ministério.';

/** Confirmação e recusa pelo link público (sem login). O token só age sobre o próprio voluntariado. */
@Injectable()
export class ScalePublicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: ScaleSettingsService,
    private readonly history: ScaleHistoryService,
  ) {}

  private async load(token: string) {
    if (!token || token.length < 20 || token.length > 100) throw new NotFoundException(INVALID);
    const row = await this.prisma.scaleVolunteeringToken.findUnique({
      where: { tokenHash: hashScaleToken(token) },
      include: { volunteering: { include: { event: true, role: { select: { name: true, instructions: true } }, schedule: { select: { ministryId: true } } } } },
    });
    if (!row || row.expiresAt < new Date()) throw new NotFoundException(INVALID);
    return row;
  }

  private rules(status: ScaleVolunteeringStatus, startsAt: Date, settings: { swapAllowed: boolean; swapDeadlineDays: number }) {
    const past = startsAt < new Date();
    const daysLeft = (startsAt.getTime() - Date.now()) / 86400000;
    const canConfirm = !past && (status === S.PENDING || status === S.DECLINED);
    const confirmedOk = status === S.CONFIRMED && settings.swapAllowed && daysLeft >= settings.swapDeadlineDays;
    const canDecline = !past && (status === S.PENDING || confirmedOk);
    const hint =
      !past && status === S.CONFIRMED && !confirmedOk ? 'O prazo para desistir já passou. Fale com o líder do seu ministério.' : null;
    return { past, canConfirm, canDecline, hint };
  }

  async view(token: string) {
    const row = await this.load(token);
    const v = row.volunteering;
    const [member, tenant, ministry, settings] = await Promise.all([
      this.prisma.member.findFirst({ where: { id: v.memberId, tenantId: v.tenantId }, select: { fullName: true, socialName: true } }),
      this.prisma.tenant.findUnique({ where: { id: v.tenantId }, select: { name: true } }),
      this.prisma.ministry.findFirst({ where: { id: v.schedule.ministryId }, select: { name: true } }),
      this.settings.resolve(v.tenantId, v.schedule.ministryId),
    ]);
    const p = localParts(v.event.startsAt);
    const r = this.rules(v.status, v.event.startsAt, settings);
    return {
      churchName: tenant?.name ?? 'Igreja',
      memberName: member ? memberDisplayName(member).split(' ')[0] : '',
      eventName: v.event.name,
      date: p.date,
      time: p.time,
      location: v.event.location,
      ministryName: ministry?.name ?? '',
      roleName: v.role.name,
      instructions: v.role.instructions,
      status: v.status,
      past: r.past,
      canConfirm: r.canConfirm,
      canDecline: r.canDecline,
      hint: r.hint,
    };
  }

  async respond(token: string, dto: PublicRespondDto) {
    const row = await this.load(token);
    const v = row.volunteering;
    const settings = await this.settings.resolve(v.tenantId, v.schedule.ministryId);
    const r = this.rules(v.status, v.event.startsAt, settings);
    if (r.past) throw new BadRequestException('Este evento já aconteceu.');
    const member = await this.prisma.member.findFirst({ where: { id: v.memberId, tenantId: v.tenantId }, select: { fullName: true, socialName: true } });
    const name = member ? memberDisplayName(member) : 'Voluntário';
    const now = new Date();
    if (dto.action === 'CONFIRM') {
      if (!r.canConfirm) throw new BadRequestException('Esta escala não está aguardando confirmação.');
      await this.prisma.$transaction(async (tx) => {
        if (v.status === S.DECLINED) await assertSlotHasRoom(tx, v.slotId, SLOT_TAKEN);
        await tx.scaleVolunteering.update({ where: { id: v.id }, data: { status: S.CONFIRMED, respondedAt: now, declineReason: null } });
      });
      await this.history.add(v.tenantId, v.eventId, { name: `${name} (link)` }, 'CONFIRMED', `${name} confirmou presença pelo link (${v.role.name}).`);
    } else {
      if (!r.canDecline) throw new BadRequestException(r.hint ?? 'Não é possível recusar esta escala.');
      await this.prisma.scaleVolunteering.update({ where: { id: v.id }, data: { status: S.DECLINED, respondedAt: now, declineReason: dto.reason ?? null } });
      await this.history.add(
        v.tenantId,
        v.eventId,
        { name: `${name} (link)` },
        'DECLINED',
        `${name} recusou pelo link (${v.role.name})${dto.reason ? `: ${dto.reason}` : '.'}`,
      );
    }
    await this.prisma.scaleVolunteeringToken.update({ where: { id: row.id }, data: { usedAt: now } });
    return this.view(token);
  }
}
