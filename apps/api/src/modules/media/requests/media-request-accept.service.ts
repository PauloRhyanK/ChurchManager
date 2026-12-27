import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { MediaRequestStatus, MediaTaskStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { MediaTeamService } from '../settings/media-team.service';
import { MediaTaskHistoryService } from '../tasks/media-task-history.service';
import { TaskNotificationsService } from '../tasks/task-notifications.service';
import type { AcceptRequestDto } from './media-requests.dto';
import { MediaRequestNotifier } from './media-request-notifier';
import { MediaRequestsService, type RequestDetailDto } from './media-requests.service';
import { nextRequestStatus } from './request-rules';

/** Passo entre demandas na coluna `TODO` (especificação 3, seção 3.3). */
const POSITION_STEP = 1000;
const TITLE_MAX = 160;

const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const ymd = (date: Date) => date.toISOString().slice(0, 10);

/** Aceite do pedido: uma demanda por peça marcada, com checklist e histórico, numa só transação. */
@Injectable()
export class MediaRequestAcceptService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly requests: MediaRequestsService,
    private readonly team: MediaTeamService,
    private readonly history: MediaTaskHistoryService,
    private readonly notifier: MediaRequestNotifier,
    private readonly taskNotifications: TaskNotificationsService,
  ) {}

  async accept(user: AuthUser, id: string, dto: AcceptRequestDto, now: Date = new Date()): Promise<RequestDetailDto> {
    const tenantId = user.tenantId;
    const request = await this.requests.findRequest(tenantId, id);
    const next = nextRequestStatus(request.status, 'ACCEPT');

    // Conferências antes de qualquer gravação: peça que não veio no corpo conta como `create: false`.
    const chosen = dto.items.map((item, n) => ({ item, n })).filter(({ item }) => item.create);
    if (chosen.length === 0) throw new BadRequestException(['Marque ao menos uma peça.']);
    const requestItems = await this.prisma.mediaRequestItem.findMany({ where: { tenantId, requestId: request.id } });
    const itemOf = new Map(requestItems.map((i) => [i.id, i]));
    const foreign = dto.items.flatMap((item, n) =>
      itemOf.has(item.requestItemId) ? [] : [`items.${n}.requestItemId não é uma peça deste pedido`],
    );
    if (foreign.length > 0) throw new BadRequestException(foreign);
    const outsiders: string[] = [];
    for (const { item, n } of chosen) {
      if (item.assigneeId && !(await this.team.has(tenantId, item.assigneeId))) {
        outsiders.push(`items.${n}.assigneeId precisa ser alguém da equipe de mídia`);
      }
    }
    if (outsiders.length > 0) throw new BadRequestException(outsiders);

    const types = await this.prisma.mediaPieceType.findMany({
      where: { tenantId, id: { in: [...new Set(chosen.map(({ item }) => itemOf.get(item.requestItemId)!.pieceTypeId))] } },
    });
    const typeOf = new Map(types.map((t) => [t.id, t]));
    const actor = await this.requests.actorOf(user);

    const tasks = await this.prisma.$transaction(async (tx) => {
      // Só um aceite passa: o outro vê a situação já trocada e leva 409.
      const { count } = await tx.mediaRequest.updateMany({
        where: {
          id: request.id,
          tenantId,
          status: { in: [MediaRequestStatus.RECEIVED, MediaRequestStatus.NEEDS_INFO] },
        },
        data: { status: next, triagedById: actor.id, triagedByName: actor.name, triagedAt: now },
      });
      if (count === 0) throw new ConflictException('Esta ação não vale para a situação atual do pedido.');

      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'media-task-' + tenantId}))`;
      const numbers = await tx.mediaTask.aggregate({ where: { tenantId }, _max: { number: true } });
      const positions = await tx.mediaTask.aggregate({
        where: { tenantId, status: MediaTaskStatus.TODO },
        _max: { position: true },
      });
      let number = numbers._max.number ?? 0;
      let position = positions._max.position ?? 0;

      const created: { id: string; title: string; dueDate: string | null }[] = [];
      for (const { item } of chosen) {
        const requestItem = itemOf.get(item.requestItemId)!;
        number += 1;
        position += POSITION_STEP;
        const title = (item.title || `${requestItem.pieceTypeName} · ${request.title}`).slice(0, TITLE_MAX);
        const dueDate = item.dueDate ? day(item.dueDate) : request.dueDate;
        const task = await tx.mediaTask.create({
          data: {
            tenantId,
            number,
            requestId: request.id,
            requestItemId: requestItem.id,
            pieceTypeId: requestItem.pieceTypeId,
            title,
            description: requestItem.quantity > 1 ? `Quantidade: ${requestItem.quantity}` : null,
            status: MediaTaskStatus.TODO,
            urgent: request.urgent,
            channels: [...request.channels],
            ministryId: request.ministryId,
            eventId: request.eventId,
            assigneeId: item.assigneeId ?? null,
            dueDate,
            position,
            createdById: actor.id,
            createdByName: actor.name,
          },
        });
        const checklist = this.checklistOf(typeOf.get(requestItem.pieceTypeId)?.defaultChecklist);
        if (checklist.length > 0) {
          await tx.mediaTaskChecklistItem.createMany({
            data: checklist.map((text, sortOrder) => ({ tenantId, taskId: task.id, text, sortOrder })),
          });
        }
        await this.history.record(tx, {
          tenantId,
          taskId: task.id,
          kind: 'CREATED',
          toStatus: MediaTaskStatus.TODO,
          meta: { requestId: request.id, requestNumber: request.number },
          actor,
        });
        created.push({ id: task.id, title, dueDate: ymd(dueDate) });
      }

      if (dto.note) await this.requests.teamMessage(tx, request, actor, dto.note);
      await this.audit.record(
        {
          tenantId,
          actor,
          module: 'media',
          entityType: 'MediaRequest',
          entityId: request.id,
          action: 'APPROVE',
          before: { status: request.status },
          after: { status: next },
          meta: { taskIds: created.map((t) => t.id) },
        },
        tx,
      );
      return created;
    });

    // Depois do commit: o aviso nunca rejeita; o contexto vem do mesmo ajudante dos outros avisos.
    await this.requests.notifyAfterCommit(user, request, (ctx) =>
      this.notifier.accepted(ctx, tasks.map((t) => ({ title: t.title, dueDate: t.dueDate }))),
    );
    await this.taskNotifications.assignedTogether(tenantId, tasks.map((t) => t.id));
    return this.requests.getDetail(user, request.id);
  }

  /** Textos do `defaultChecklist` do tipo (lista de textos em JSON), sem vazios, até 255 caracteres. */
  private checklistOf(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((v) => (typeof v === 'string' && v.trim() ? [v.trim().slice(0, 255)] : []));
  }
}
