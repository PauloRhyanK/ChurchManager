import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, ScaleSwapStatus, ScaleVolunteeringStatus } from '@prisma/client';
import { escapeHtml } from '../mail/html';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RequestSwapDto, SwapsQueryDto } from './dto/schedules-ops.dto';
import { ScaleGridService } from './scale-grid.service';
import { ScaleHistoryService } from './scale-history.service';
import { ScaleMineService } from './scale-mine.service';
import { ScaleNotifyService, formatWhen } from './scale-notify.service';
import { ScaleSettingsService } from './scale-settings.service';
import { localParts, memberDisplayName, notFound } from './schedules.shared';

const S = ScaleVolunteeringStatus;
const W = ScaleSwapStatus;
const CLOSED = 'Este pedido de troca não está mais aberto.';

type SwapRow = Prisma.ScaleSwapRequestGetPayload<{
  include: { volunteering: { include: { event: true; role: { select: { name: true } }; schedule: { select: { ministryId: true } } } } };
}>;
const INCLUDE = {
  volunteering: { include: { event: true, role: { select: { name: true } }, schedule: { select: { ministryId: true } } } },
} satisfies Prisma.ScaleSwapRequestInclude;

/** Pedidos de troca: voluntário pede, substituto aceita, líder aprova quando a configuração exige. */
@Injectable()
export class ScaleSwapsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: ScaleSettingsService,
    private readonly history: ScaleHistoryService,
    private readonly mine: ScaleMineService,
    private readonly grid: ScaleGridService,
    private readonly notifier: ScaleNotifyService,
  ) {}

  // ---------- util ----------
  private async names(tenantId: string, ids: (string | null)[]) {
    const list = [...new Set(ids.filter((x): x is string => !!x))];
    const rows = list.length
      ? await this.prisma.member.findMany({ where: { tenantId, id: { in: list } }, select: { id: true, fullName: true, socialName: true, email: true } })
      : [];
    return new Map(rows.map((m) => [m.id, { name: memberDisplayName(m), email: m.email }]));
  }

  private async leaderEmails(tenantId: string, ministryId: string): Promise<string[]> {
    const rows = await this.prisma.memberMinistry.findMany({
      where: { tenantId, ministryId, isLeader: true, leftAt: null, member: { archivedAt: null, email: { not: null } } },
      select: { member: { select: { email: true } } },
    });
    return [...new Set(rows.map((r) => r.member.email).filter((e): e is string => !!e))];
  }

  private async mail(to: string[], subject: string, line: string) {
    for (const addr of to) {
      await this.notifier.send({
        to: addr,
        subject,
        html: `<p>${escapeHtml(line)}</p><p><a href="${escapeHtml(this.notifier.panelUrl())}">Abrir o painel</a></p>`,
        text: `${line}\n${this.notifier.panelUrl()}`,
      });
    }
  }

  private describe(sw: SwapRow) {
    return `${sw.volunteering.event.name} (${formatWhen(sw.volunteering.event.startsAt)}), função ${sw.volunteering.role.name}`;
  }

  private async load(tenantId: string, id: string): Promise<SwapRow> {
    const sw = await this.prisma.scaleSwapRequest.findFirst({ where: { id, tenantId }, include: INCLUDE });
    if (!sw) notFound('Pedido de troca');
    return sw;
  }

  private async expire(tenantId: string) {
    await this.prisma.scaleSwapRequest.updateMany({
      where: { tenantId, status: W.OPEN, volunteering: { event: { startsAt: { lt: new Date() } } } },
      data: { status: W.EXPIRED, resolvedAt: new Date() },
    });
  }

  /** Efetiva a troca: a vaga passa ao substituto. */
  private async complete(tenantId: string, sw: SwapRow, replacementId: string, actor: { id?: string; name?: string }, status: ScaleVolunteeringStatus) {
    const v = sw.volunteering;
    const dup = await this.prisma.scaleVolunteering.findUnique({ where: { slotId_memberId: { slotId: v.slotId, memberId: replacementId } } });
    if (dup) throw new BadRequestException('Essa pessoa já está nessa vaga.');
    const n = await this.names(tenantId, [sw.requestedByMemberId, replacementId]);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      // Só o primeiro a fechar o pedido leva a vaga; quem chega junto recebe a mensagem de encerrado.
      const won = await tx.scaleSwapRequest.updateMany({
        where: { id: sw.id, status: W.OPEN, replacementMemberId: sw.replacementMemberId },
        data: { status: W.ACCEPTED, replacementMemberId: replacementId, resolvedAt: now },
      });
      if (!won.count) throw new BadRequestException(CLOSED);
      await tx.scaleVolunteeringToken.deleteMany({ where: { volunteeringId: v.id } });
      await tx.scaleVolunteering.update({
        where: { id: v.id },
        data: {
          memberId: replacementId,
          status,
          autoAssigned: false,
          warning: null,
          respondedAt: status === S.CONFIRMED ? now : null,
          notifiedAt: now,
          declineReason: null,
          checkinAt: null,
          checkoutAt: null,
        },
      });
      await this.history.add(
        tenantId,
        v.eventId,
        actor,
        'SWAP_DONE',
        `Troca concluída: ${n.get(replacementId)?.name ?? 'Pessoa'} assumiu a vaga de ${n.get(sw.requestedByMemberId)?.name ?? 'Pessoa'} (${v.role.name}).`,
        tx,
      );
      await this.audit.record(
        { tenantId, actor: actor.id ? { id: actor.id } : undefined, module: 'schedules', entityType: 'ScaleSwapRequest', entityId: sw.id, action: 'SWAP_DONE' },
        tx,
      );
    });
    const emails = [n.get(sw.requestedByMemberId)?.email, n.get(replacementId)?.email].filter((e): e is string => !!e);
    await this.mail(emails, 'Troca de escala concluída', `A troca foi concluída: ${n.get(replacementId)?.name} assumiu ${this.describe(sw)}.`);
  }

  // ---------- voluntário ----------
  /** Substitutos possíveis para a vaga do próprio voluntário. */
  async candidates(tenantId: string, userId: string, volunteeringId: string) {
    const me = await this.mine.requireMember(tenantId, userId);
    const v = await this.prisma.scaleVolunteering.findFirst({ where: { id: volunteeringId, tenantId, memberId: me.id }, select: { slotId: true } });
    if (!v) notFound('Escala');
    const { available } = await this.grid.candidates(tenantId, v.slotId, {});
    return { items: available.map((c) => ({ memberId: c.memberId, name: c.name, priority: c.priority })) };
  }

  async request(tenantId: string, userId: string, volunteeringId: string, dto: RequestSwapDto) {
    const me = await this.mine.requireMember(tenantId, userId);
    const v = await this.prisma.scaleVolunteering.findFirst({
      where: { id: volunteeringId, tenantId, memberId: me.id },
      include: { event: true, role: { select: { name: true } }, schedule: { select: { ministryId: true } } },
    });
    if (!v) notFound('Escala');
    if (v.event.startsAt < new Date()) throw new BadRequestException('Este evento já aconteceu.');
    if (v.status !== S.PENDING && v.status !== S.CONFIRMED) throw new BadRequestException('Não é possível pedir troca desta escala agora.');
    const settings = await this.settings.resolve(tenantId, v.schedule.ministryId);
    const daysLeft = (v.event.startsAt.getTime() - Date.now()) / 86400000;
    if (!settings.swapAllowed) throw new BadRequestException('A troca não está liberada para este ministério. Fale com o líder.');
    if (daysLeft < settings.swapDeadlineDays) {
      throw new BadRequestException(`O prazo para pedir troca é de ${settings.swapDeadlineDays} dia(s) antes do evento. Fale com o líder.`);
    }
    if (dto.suggestedMemberId) {
      const { available } = await this.grid.candidates(tenantId, v.slotId, {});
      if (!available.some((c) => c.memberId === dto.suggestedMemberId)) {
        throw new BadRequestException('Essa pessoa não pode assumir a vaga (função, disponibilidade ou horário).');
      }
    }
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.scaleSwapRequest.updateMany({ where: { volunteeringId: v.id, status: W.OPEN }, data: { status: W.CANCELLED, resolvedAt: new Date() } });
      const sw = await tx.scaleSwapRequest.create({
        data: {
          tenantId,
          volunteeringId: v.id,
          requestedByMemberId: me.id,
          suggestedMemberId: dto.suggestedMemberId ?? null,
          reason: dto.reason ?? null,
        },
      });
      await tx.scaleVolunteering.update({ where: { id: v.id }, data: { status: S.SWAP_REQUESTED } });
      await this.history.add(tenantId, v.eventId, { id: userId }, 'SWAP_REQUESTED', `${memberDisplayName(me)} pediu troca (${v.role.name})${dto.reason ? `: ${dto.reason}` : '.'}`, tx);
      return sw;
    });
    const n = await this.names(tenantId, [dto.suggestedMemberId ?? null]);
    const line = `${memberDisplayName(me)} pediu troca: ${v.event.name} (${formatWhen(v.event.startsAt)}), função ${v.role.name}.`;
    if (dto.suggestedMemberId && n.get(dto.suggestedMemberId)?.email) {
      await this.mail([n.get(dto.suggestedMemberId)!.email!], 'Pedido de troca de escala', `${line} Abra "Minhas escalas" para aceitar.`);
    }
    if (settings.notifyLeadersOnSwap) await this.mail(await this.leaderEmails(tenantId, v.schedule.ministryId), 'Pedido de troca de escala', line);
    return { id: created.id };
  }

  async cancel(tenantId: string, userId: string, id: string) {
    const me = await this.mine.requireMember(tenantId, userId);
    const sw = await this.load(tenantId, id);
    if (sw.requestedByMemberId !== me.id) notFound('Pedido de troca');
    return this.reject(tenantId, userId, sw, 'SWAP_CANCELLED', `${memberDisplayName(me)} cancelou o pedido de troca.`);
  }

  /** Trocas esperando resposta do próprio voluntário (sugeridas a ele ou abertas para a função dele). */
  async forMe(tenantId: string, userId: string) {
    const me = await this.mine.memberOf(tenantId, userId);
    if (!me) return { items: [] };
    await this.expire(tenantId);
    const myRoles = await this.prisma.scaleVolunteerRole.findMany({ where: { tenantId, memberId: me.id }, select: { roleId: true } });
    const rows = await this.prisma.scaleSwapRequest.findMany({
      where: {
        tenantId,
        status: W.OPEN,
        replacementMemberId: null,
        requestedByMemberId: { not: me.id },
        OR: [{ suggestedMemberId: me.id }, { suggestedMemberId: null, volunteering: { roleId: { in: myRoles.map((r) => r.roleId) } } }],
      },
      orderBy: { createdAt: 'desc' },
      include: INCLUDE,
    });
    const n = await this.names(tenantId, rows.map((r) => r.requestedByMemberId));
    return {
      items: rows.map((r) => {
        const p = localParts(r.volunteering.event.startsAt);
        return {
          id: r.id,
          requestedBy: n.get(r.requestedByMemberId)?.name ?? 'Pessoa',
          eventName: r.volunteering.event.name,
          date: p.date,
          time: p.time,
          roleName: r.volunteering.role.name,
          reason: r.reason,
          suggestedToMe: r.suggestedMemberId === me.id,
        };
      }),
    };
  }

  async accept(tenantId: string, userId: string, id: string) {
    const me = await this.mine.requireMember(tenantId, userId);
    await this.expire(tenantId);
    const sw = await this.load(tenantId, id);
    if (sw.status !== W.OPEN || sw.replacementMemberId) throw new BadRequestException(CLOSED);
    if (sw.requestedByMemberId === me.id) throw new BadRequestException('Você não pode aceitar a própria troca.');
    if (sw.suggestedMemberId && sw.suggestedMemberId !== me.id) throw new BadRequestException('Este pedido foi sugerido a outra pessoa.');
    const { available } = await this.grid.candidates(tenantId, sw.volunteering.slotId, {});
    if (!available.some((c) => c.memberId === me.id)) {
      throw new BadRequestException('Você não pode assumir esta vaga (função, disponibilidade ou horário).');
    }
    const settings = await this.settings.resolve(tenantId, sw.volunteering.schedule.ministryId);
    if (settings.swapRequiresApproval) {
      const won = await this.prisma.scaleSwapRequest.updateMany({ where: { id, status: W.OPEN, replacementMemberId: null }, data: { replacementMemberId: me.id } });
      if (!won.count) throw new BadRequestException(CLOSED);
      await this.history.add(tenantId, sw.volunteering.eventId, { id: userId }, 'SWAP_ACCEPTED', `${memberDisplayName(me)} aceitou assumir a vaga (${sw.volunteering.role.name}); aguarda aprovação do líder.`);
      await this.mail(await this.leaderEmails(tenantId, sw.volunteering.schedule.ministryId), 'Troca aguardando sua aprovação', `${memberDisplayName(me)} aceitou assumir ${this.describe(sw)}.`);
      return { ok: true, status: 'WAITING_APPROVAL' as const };
    }
    await this.complete(tenantId, sw, me.id, { id: userId }, S.CONFIRMED);
    return { ok: true, status: 'DONE' as const };
  }

  // ---------- líder ----------
  async list(tenantId: string, q: SwapsQueryDto) {
    await this.expire(tenantId);
    const view = q.view ?? 'open';
    const status: Prisma.ScaleSwapRequestWhereInput =
      view === 'open' ? { status: W.OPEN, replacementMemberId: null } : view === 'waiting' ? { status: W.OPEN, replacementMemberId: { not: null } } : view === 'done' ? { status: { not: W.OPEN } } : {};
    const rows = await this.prisma.scaleSwapRequest.findMany({
      where: { tenantId, ...status, ...(q.ministryId && { volunteering: { schedule: { ministryId: q.ministryId } } }) },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: INCLUDE,
    });
    const n = await this.names(tenantId, rows.flatMap((r) => [r.requestedByMemberId, r.suggestedMemberId, r.replacementMemberId]));
    const ministries = await this.prisma.ministry.findMany({
      where: { tenantId, id: { in: [...new Set(rows.map((r) => r.volunteering.schedule.ministryId))] } },
      select: { id: true, name: true },
    });
    const mName = new Map(ministries.map((m) => [m.id, m.name]));
    return {
      items: rows.map((r) => {
        const p = localParts(r.volunteering.event.startsAt);
        return {
          id: r.id,
          status: r.status,
          state: r.status !== W.OPEN ? r.status : r.replacementMemberId ? 'WAITING_APPROVAL' : 'OPEN',
          reason: r.reason,
          createdAt: r.createdAt,
          resolvedAt: r.resolvedAt,
          eventId: r.volunteering.eventId,
          eventName: r.volunteering.event.name,
          date: p.date,
          time: p.time,
          ministryName: mName.get(r.volunteering.schedule.ministryId) ?? '',
          roleName: r.volunteering.role.name,
          slotId: r.volunteering.slotId,
          requestedBy: n.get(r.requestedByMemberId)?.name ?? 'Pessoa',
          suggested: r.suggestedMemberId ? (n.get(r.suggestedMemberId)?.name ?? 'Pessoa') : null,
          replacement: r.replacementMemberId ? (n.get(r.replacementMemberId)?.name ?? 'Pessoa') : null,
        };
      }),
    };
  }

  private async reject(tenantId: string, actorId: string, sw: SwapRow, kind: string, text: string) {
    if (sw.status !== W.OPEN) throw new BadRequestException('Este pedido já foi encerrado.');
    const v = sw.volunteering;
    await this.prisma.$transaction(async (tx) => {
      await tx.scaleSwapRequest.update({ where: { id: sw.id }, data: { status: W.CANCELLED, resolvedAt: new Date() } });
      if (v.status === S.SWAP_REQUESTED) {
        await tx.scaleVolunteering.update({ where: { id: v.id }, data: { status: v.respondedAt ? S.CONFIRMED : S.PENDING } });
      }
      await this.history.add(tenantId, v.eventId, { id: actorId }, kind, text, tx);
    });
    return { ok: true };
  }

  async approve(tenantId: string, actorId: string, id: string) {
    const sw = await this.load(tenantId, id);
    if (sw.status !== W.OPEN || !sw.replacementMemberId) throw new BadRequestException('Este pedido não está aguardando aprovação.');
    await this.complete(tenantId, sw, sw.replacementMemberId, { id: actorId }, S.CONFIRMED);
    return { ok: true };
  }

  async decline(tenantId: string, actorId: string, id: string) {
    const sw = await this.load(tenantId, id);
    if (sw.replacementMemberId) {
      // Recusa a substituição: o pedido volta a ficar aberto.
      await this.prisma.scaleSwapRequest.update({ where: { id }, data: { replacementMemberId: null } });
      await this.history.add(tenantId, sw.volunteering.eventId, { id: actorId }, 'SWAP_REJECTED', 'O líder não aprovou o substituto; o pedido voltou a ficar aberto.');
      return { ok: true };
    }
    return this.reject(tenantId, actorId, sw, 'SWAP_CANCELLED', 'O líder encerrou o pedido de troca.');
  }

  /** O líder escolhe o substituto direto. */
  async assign(tenantId: string, actorId: string, id: string, memberId: string) {
    await this.expire(tenantId);
    const sw = await this.load(tenantId, id);
    if (sw.status !== W.OPEN) throw new BadRequestException('Este pedido já foi encerrado.');
    const { available } = await this.grid.candidates(tenantId, sw.volunteering.slotId, {});
    if (!available.some((c) => c.memberId === memberId)) throw new BadRequestException('Essa pessoa não está disponível para a vaga.');
    await this.complete(tenantId, sw, memberId, { id: actorId }, S.PENDING);
    return { ok: true };
  }

  async candidatesForLeader(tenantId: string, id: string) {
    const sw = await this.load(tenantId, id);
    const { available } = await this.grid.candidates(tenantId, sw.volunteering.slotId, {});
    return { items: available.map((c) => ({ memberId: c.memberId, name: c.name, priority: c.priority })) };
  }
}
