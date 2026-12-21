import { BadRequestException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { type MediaPieceType, type Prisma, type Tenant } from '@prisma/client';
import { CryptoService } from '../../../common/crypto.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { type AuditActor, AuditService } from '../../audit/audit.service';
import type { PieceTypeQuestion } from '../settings/media-piece-type-defaults';
import { MediaPieceTypesService } from '../settings/media-piece-types.service';
import { MediaRequestNotifier } from './media-request-notifier';
import type { RequestBodyDto, RequestItemDto } from './media-requests.dto';
import { MediaLinksService } from './request-links';
import { REQUEST_LIMITS, assertDueDateInRange, lateByDays, todayInBrasilia } from './request-rules';
import { newTrackingToken } from './request-tokens';

export type RequestOrigin = 'PUBLIC_FORM' | 'PANEL';

export type CreateRequestInput = {
  tenant: Pick<Tenant, 'id' | 'slug' | 'name'>;
  origin: RequestOrigin;
  body: RequestBodyDto;
  attachmentIds?: string[];
  /** Lote do `formToken`: os anexos têm de ter vindo dele. */
  batchId?: string;
  /** Quem cadastrou pelo painel; nulo no formulário público. */
  actor?: AuditActor | null;
  now?: Date;
};

export type CreatedRequest = { id: string; number: number; urgent: boolean; trackingUrl: string };

/** Situações em que o pedido ainda conta como aberto. */
const OPEN_STATUSES = ['RECEIVED', 'NEEDS_INFO'] as const;
/** Situações do anexo que já terminou de subir. */
const ATTACHABLE_STATUSES = ['PROCESSING', 'ACTIVE'] as const;
const ANSWER_TEXT_MAX = 500;

const bad = (message: string) => new BadRequestException([message]);

/** `YYYY-MM-DD` → coluna `@db.Date` (meia-noite UTC). */
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

/** Resposta vazia (`undefined`, `null`, texto só com espaços) conta como não respondida. */
const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

@Injectable()
export class MediaRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
    private readonly links: MediaLinksService,
    private readonly pieceTypes: MediaPieceTypesService,
    private readonly notifier: MediaRequestNotifier,
  ) {}

  /**
   * Cria o pedido (formulário público ou painel). A ordem das conferências decide qual erro
   * aparece primeiro: data, ministério e evento, tipos de peça, respostas, urgência, limite por
   * telefone (só no formulário), anexos. O aviso por e-mail sai depois da transação e nunca falha.
   */
  async create(input: CreateRequestInput): Promise<CreatedRequest> {
    const { tenant, origin, body } = input;
    const tenantId = tenant.id;
    const today = todayInBrasilia(input.now ?? new Date());

    // 1. Data pedida de hoje a 365 dias.
    assertDueDateInRange(body.dueDate, today);

    // 2. Ministério (da lista ou escrito) e evento da igreja.
    await this.assertMinistryAndEvent(tenantId, body);

    // 3. Tipos de peça disponíveis; 4. respostas às perguntas de cada tipo.
    const types = await this.resolvePieceTypes(tenantId, origin, body.items);
    const answers = this.checkAnswers(body.items, types);

    // 5. Urgência: atraso de cada peça; urgente exige justificativa.
    const lateBy = types.map((t) => lateByDays(body.dueDate, t.minLeadDays, today));
    const urgent = lateBy.some((d) => d > 0);
    if (urgent && !body.urgentReason) {
      throw bad('urgentReason é obrigatório quando alguma peça está fora do prazo');
    }

    // 6. Formulário público: até 5 pedidos abertos por telefone.
    if (origin === 'PUBLIC_FORM') await this.assertPhoneQuota(tenantId, body.requester.phone);

    const attachmentIds = [...new Set(input.attachmentIds ?? [])];
    const { token, hash } = newTrackingToken();
    const trackingTokenEnc = this.crypto.encrypt(token);

    const request = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'media-request-' + tenantId}))`;
      // 7. Anexos: conferidos sob a trava, para o mesmo arquivo não entrar em dois pedidos.
      await this.assertAttachments(tx, tenantId, attachmentIds, input.batchId);

      const agg = await tx.mediaRequest.aggregate({ where: { tenantId }, _max: { number: true } });
      const number = (agg._max.number ?? 0) + 1;
      const created = await tx.mediaRequest.create({
        data: {
          tenantId,
          number,
          origin,
          urgent,
          urgentReason: urgent ? (body.urgentReason ?? null) : null,
          requesterName: body.requester.name,
          requesterPhone: body.requester.phone,
          requesterEmail: body.requester.email ?? null,
          ministryId: body.ministryId ?? null,
          ministryOther: body.ministryOther ?? null,
          eventId: body.eventId ?? null,
          title: body.title,
          objective: body.objective,
          audience: body.audience ?? null,
          mandatoryText: body.mandatoryText ?? null,
          referenceLinks: [...(body.referenceLinks ?? [])],
          channels: [...(body.channels ?? [])],
          campaignStartDate: body.campaignStartDate ? day(body.campaignStartDate) : null,
          dueDate: day(body.dueDate),
          approverName: body.approver?.name ?? null,
          approverPhone: body.approver?.phone ?? null,
          approverEmail: body.approver?.email ?? null,
          trackingTokenHash: hash,
          trackingTokenEnc,
        },
      });
      const items = body.items.map((item, n) => ({
        tenantId,
        requestId: created.id,
        pieceTypeId: types[n].id,
        pieceTypeName: types[n].name,
        quantity: item.quantity,
        answers: answers[n],
        notes: item.notes ?? null,
        lateByDays: lateBy[n],
      }));
      await tx.mediaRequestItem.createMany({ data: items });
      if (attachmentIds.length > 0) {
        await tx.mediaRequestAttachment.createMany({
          data: attachmentIds.map((assetId) => ({ requestId: created.id, assetId, tenantId })),
        });
      }
      await this.audit.record(
        {
          tenantId,
          actor: input.actor ?? null,
          module: 'media',
          entityType: 'MediaRequest',
          entityId: created.id,
          action: 'CREATE',
          // Sem telefone, e-mail nem token: a auditoria aparece no painel.
          after: {
            number,
            origin,
            status: created.status,
            urgent,
            title: created.title,
            dueDate: body.dueDate,
            requesterName: created.requesterName,
            ministryId: created.ministryId,
            ministryOther: created.ministryOther,
            eventId: created.eventId,
            items: items.map((i) => ({ pieceTypeName: i.pieceTypeName, quantity: i.quantity, lateByDays: i.lateByDays })),
            attachmentIds,
          },
        },
        tx,
      );
      return created;
    });

    const trackingUrl = this.links.trackingUrl(tenant.slug, token);
    await this.notifier.requestReceived({
      tenantId,
      churchName: tenant.name,
      requestId: request.id,
      number: request.number,
      title: request.title,
      urgent,
      requesterName: request.requesterName,
      requesterEmail: request.requesterEmail,
      trackingUrl,
    });
    return { id: request.id, number: request.number, urgent, trackingUrl };
  }

  /** Exatamente um entre `ministryId` e `ministryOther`; ministério e evento têm de ser da igreja. */
  private async assertMinistryAndEvent(tenantId: string, body: RequestBodyDto): Promise<void> {
    if (!body.ministryId === !body.ministryOther) {
      throw bad('ministryId informe o ministério da lista ou escreva outro');
    }
    if (body.ministryId) {
      const ministry = await this.prisma.ministry.findFirst({
        where: { id: body.ministryId, tenantId },
        select: { id: true },
      });
      if (!ministry) throw bad('ministryId deve ser um ministério da igreja');
    }
    if (body.eventId) {
      const event = await this.prisma.event.findFirst({ where: { id: body.eventId, tenantId }, select: { id: true } });
      if (!event) throw bad('eventId deve ser um evento da igreja');
    }
  }

  /** Tipo de cada peça, na ordem: ativo e da igreja; no formulário público, também visível nele. */
  private async resolvePieceTypes(
    tenantId: string,
    origin: RequestOrigin,
    items: RequestItemDto[],
  ): Promise<MediaPieceType[]> {
    const byId = new Map((await this.pieceTypes.list(tenantId)).map((t) => [t.id, t]));
    const usable = (t: MediaPieceType | undefined): t is MediaPieceType =>
      !!t && t.active && (origin !== 'PUBLIC_FORM' || t.showInBriefing);
    const types = items.map((item) => byId.get(item.pieceTypeId));
    const errors = types.flatMap((t, n) => (usable(t) ? [] : [`items.${n}.pieceTypeId tipo de peça indisponível`]));
    if (errors.length > 0) throw new BadRequestException(errors);
    return types as MediaPieceType[];
  }

  /**
   * Respostas de cada peça contra as perguntas do tipo: só chaves que existem, obrigatória
   * respondida, `SELECT` com valor da lista, `NUMBER` finito, `TEXT` até 500. Devolve, por peça,
   * só as respostas dadas (texto aparado), que é o que vai para a coluna.
   */
  private checkAnswers(items: RequestItemDto[], types: MediaPieceType[]): Record<string, string | number>[] {
    const errors: string[] = [];
    const result = items.map((item, n) => {
      const questions = (Array.isArray(types[n].extraQuestions) ? types[n].extraQuestions : []) as PieceTypeQuestion[];
      const given = item.answers ?? {};
      const out: Record<string, string | number> = {};
      const keys = new Set(questions.map((q) => q.key));
      for (const key of Object.keys(given)) {
        if (!keys.has(key)) errors.push(`items.${n}.answers.${key} não é uma pergunta deste tipo de peça`);
      }
      for (const q of questions) {
        const field = `items.${n}.answers.${q.key}`;
        const value = Object.prototype.hasOwnProperty.call(given, q.key) ? given[q.key] : undefined;
        if (isBlank(value)) {
          if (q.required) errors.push(`${field} é obrigatória`);
          continue;
        }
        if (q.type === 'NUMBER') {
          if (typeof value === 'number' && Number.isFinite(value)) out[q.key] = value;
          else errors.push(`${field} deve ser um número`);
        } else if (typeof value !== 'string') {
          errors.push(`${field} deve ser um texto`);
        } else if (q.type === 'SELECT') {
          const choice = value.trim();
          if ((q.options ?? []).includes(choice)) out[q.key] = choice;
          else errors.push(`${field} deve ser uma das opções`);
        } else {
          const text = value.trim();
          if (text.length <= ANSWER_TEXT_MAX) out[q.key] = text;
          else errors.push(`${field} deve ter no máximo ${ANSWER_TEXT_MAX} caracteres`);
        }
      }
      return out;
    });
    if (errors.length > 0) throw new BadRequestException(errors);
    return result;
  }

  private async assertPhoneQuota(tenantId: string, requesterPhone: string): Promise<void> {
    const open = await this.prisma.mediaRequest.count({
      where: { tenantId, requesterPhone, status: { in: [...OPEN_STATUSES] } },
    });
    if (open >= REQUEST_LIMITS.maxOpenPerPhone) {
      throw new HttpException(
        `Este telefone já tem ${REQUEST_LIMITS.maxOpenPerPhone} pedidos em aberto. Aguarde a resposta da equipe.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /**
   * Cada anexo: arquivo da igreja vindo de pedido (`REQUEST`), do mesmo lote do formulário, já
   * enviado (`PROCESSING` ou `ACTIVE`) e ainda sem pedido. Sem lote, nenhum anexo vale.
   */
  private async assertAttachments(
    tx: Prisma.TransactionClient,
    tenantId: string,
    ids: string[],
    batchId: string | undefined,
  ): Promise<void> {
    if (ids.length === 0) return;
    const invalid = () => bad('attachmentIds anexo inválido ou envio não concluído');
    if (!batchId || ids.length > REQUEST_LIMITS.maxAttachments) throw invalid();
    const found = await tx.mediaAsset.count({
      where: {
        tenantId,
        id: { in: ids },
        source: 'REQUEST',
        uploadBatchId: batchId,
        status: { in: [...ATTACHABLE_STATUSES] },
      },
    });
    if (found !== ids.length) throw invalid();
    const linked = await tx.mediaRequestAttachment.count({ where: { tenantId, assetId: { in: ids } } });
    if (linked > 0) throw invalid();
  }
}
