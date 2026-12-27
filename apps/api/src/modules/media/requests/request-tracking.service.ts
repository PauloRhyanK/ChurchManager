import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { type MediaRequest, Prisma, type Tenant } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ApprovalLinksService } from '../approvals/approval-links.service';
import { type RequestMailContext, MediaRequestNotifier } from './media-request-notifier';
import type { MessageDto } from './media-requests.dto';
import { MediaLinksService } from './request-links';
import { canCancel, canReply, nextRequestStatus } from './request-rules';
import { hashTrackingToken } from './request-tokens';

/** Token de 32 bytes em base64url: 43 caracteres. Qualquer outra forma nem chega ao banco. */
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

/** Autor das mensagens gravadas por quem abre o link. */
const REQUESTER = 'REQUESTER';

export type TrackingDto = {
  number: number;
  status: MediaRequest['status'];
  title: string;
  createdAt: string;
  dueDate: string;
  urgent: boolean;
  rejectReason: string | null;
  canReply: boolean;
  canCancel: boolean;
  items: {
    pieceType: string;
    quantity: number;
    /** `approvalUrl`: a página para aprovar, quando é a vez do solicitante. */
    task: { number: number; status: string; dueDate: string | null; approvalUrl: string | null } | null;
  }[];
  messages: { author: string; authorName: string; body: string; createdAt: string }[];
};

type TrackingItemInput = {
  pieceTypeName: string;
  quantity: number;
  task: { number: number; status: string; dueDate: Date | null; approvalUrl: string | null } | null;
};

const ymd = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Uma peça do acompanhamento. Só nome, quantidade e a demanda (número, situação, prazo e o link de
 * aprovação do próprio solicitante): nada de id, responsável nem contato.
 */
export function toTrackingItem(item: TrackingItemInput): TrackingDto['items'][number] {
  return {
    pieceType: item.pieceTypeName,
    quantity: item.quantity,
    task: item.task
      ? {
          number: item.task.number,
          status: item.task.status,
          dueDate: item.task.dueDate ? ymd(item.task.dueDate) : null,
          approvalUrl: item.task.approvalUrl,
        }
      : null,
  };
}

/**
 * Acompanhamento do pedido pelo link (sem login). A igreja vem do `slug` da rota e o pedido, do
 * hash do token: token malformado, desconhecido ou de outra igreja é sempre 404, sem distinção.
 */
@Injectable()
export class RequestTrackingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly links: MediaLinksService,
    private readonly notifier: MediaRequestNotifier,
    private readonly approvals: ApprovalLinksService,
  ) {}

  async getByToken(tenant: Pick<Tenant, 'id' | 'slug'>, token: string, now: Date = new Date()): Promise<TrackingDto> {
    return this.view(tenant, await this.find(tenant, token), now);
  }

  async postMessage(
    tenant: Pick<Tenant, 'id' | 'slug' | 'name'>,
    token: string,
    dto: MessageDto,
    now: Date = new Date(),
  ): Promise<TrackingDto> {
    const request = await this.find(tenant, token);
    if (!canReply(request, now)) throw new ConflictException('Este pedido não aceita mais mensagens.');

    const reopen = request.status === 'NEEDS_INFO' ? nextRequestStatus(request.status, 'REQUESTER_REPLY') : null;
    const updated = await this.transition(request, reopen, async (tx) => {
      await tx.mediaRequestMessage.create({
        data: {
          tenantId: tenant.id,
          requestId: request.id,
          author: REQUESTER,
          authorName: request.requesterName,
          body: dto.body,
        },
      });
    });
    await this.notifier.requesterReplied(this.mailContext(tenant, token, updated), dto.body);
    return this.view(tenant, updated, now);
  }

  async cancel(tenant: Pick<Tenant, 'id' | 'slug' | 'name'>, token: string, now: Date = new Date()): Promise<TrackingDto> {
    const request = await this.find(tenant, token);
    const next = nextRequestStatus(request.status, 'CANCEL');
    const updated = await this.transition(request, next, async (tx) => {
      await this.audit.record(
        {
          tenantId: tenant.id,
          actor: null,
          module: 'media',
          entityType: 'MediaRequest',
          entityId: request.id,
          action: 'CANCEL',
          before: { status: request.status },
          after: { status: next },
        },
        tx,
      );
    });
    await this.notifier.requesterCanceled(this.mailContext(tenant, token, updated));
    return this.view(tenant, updated, now);
  }

  private async find(tenant: Pick<Tenant, 'id'>, token: string): Promise<MediaRequest> {
    const request = TOKEN_FORMAT.test(token)
      ? await this.prisma.mediaRequest.findFirst({
          where: { tenantId: tenant.id, trackingTokenHash: hashTrackingToken(token) },
        })
      : null;
    if (!request) throw new NotFoundException('Pedido não encontrado.');
    return request;
  }

  /**
   * Roda `work` e, se `next` vier, muda a situação na mesma transação. A troca só vale se o pedido
   * ainda estiver na situação lida (outra ação entre a leitura e a gravação dá 409). Sem e-mail
   * nem storage aqui dentro: o aviso sai depois.
   */
  private async transition(
    request: MediaRequest,
    next: MediaRequest['status'] | null,
    work: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<MediaRequest> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = next
          ? await tx.mediaRequest.update({
              where: { id: request.id, tenantId: request.tenantId, status: request.status },
              data: { status: next },
            })
          : request;
        await work(tx);
        return updated;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new ConflictException('Esta ação não vale para a situação atual do pedido.');
      }
      throw error;
    }
  }

  private mailContext(tenant: Pick<Tenant, 'id' | 'slug' | 'name'>, token: string, r: MediaRequest): RequestMailContext {
    return {
      tenantId: tenant.id,
      churchName: tenant.name,
      requestId: r.id,
      number: r.number,
      title: r.title,
      urgent: r.urgent,
      requesterName: r.requesterName,
      requesterEmail: r.requesterEmail,
      trackingUrl: this.links.trackingUrl(tenant.slug, token),
    };
  }

  private async view(tenant: Pick<Tenant, 'id' | 'slug'>, request: MediaRequest, now: Date): Promise<TrackingDto> {
    const tenantId = request.tenantId;
    const [items, messages] = await Promise.all([
      this.prisma.mediaRequestItem.findMany({
        where: { tenantId, requestId: request.id },
        select: { id: true, pieceTypeName: true, quantity: true },
      }),
      this.prisma.mediaRequestMessage.findMany({
        where: { tenantId, requestId: request.id },
        orderBy: { createdAt: 'asc' },
        select: { author: true, authorName: true, body: true, createdAt: true },
      }),
    ]);
    const tasks = items.length
      ? await this.prisma.mediaTask.findMany({
          where: { tenantId, requestItemId: { in: items.map((i) => i.id) } },
          select: { id: true, requestItemId: true, number: true, status: true, dueDate: true },
        })
      : [];
    const urls = await this.approvals.trackingApprovalUrls(tenant, request, tasks.map((t) => t.id));
    const taskOf = new Map(tasks.map((t) => [t.requestItemId, { ...t, approvalUrl: urls.get(t.id) ?? null }]));

    return {
      number: request.number,
      status: request.status,
      title: request.title,
      createdAt: request.createdAt.toISOString(),
      dueDate: ymd(request.dueDate),
      urgent: request.urgent,
      rejectReason: request.rejectReason,
      canReply: canReply(request, now),
      canCancel: canCancel(request),
      items: items.map((i) => toTrackingItem({ ...i, task: taskOf.get(i.id) ?? null })),
      messages: messages.map((m) => ({
        author: m.author,
        authorName: m.authorName,
        body: m.body,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  }
}
