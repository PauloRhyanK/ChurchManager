import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { type MediaPieceType, type MediaRequest, Prisma, type Tenant } from '@prisma/client';
import { CryptoService } from '../../../common/crypto.service';
import { type Paged, pageArgs, toPaged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { type AuditActor, AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { formatDateOnly, formatTimeOnly } from '../../events/event-format.util';
import { MEDIA_ASSET_INCLUDE, type MediaAssetDto } from '../assets/media-asset.dto';
import { MediaAssetsService } from '../assets/media-assets.service';
import type { PieceTypeQuestion } from '../settings/media-piece-type-defaults';
import { MediaPieceTypesService } from '../settings/media-piece-types.service';
import { MediaRequestNotifier, type RequestMailContext } from './media-request-notifier';
import type {
  ListRequestsQueryDto,
  MessageDto,
  RejectRequestDto,
  RequestBodyDto,
  RequestInfoDto,
  RequestItemDto,
  UpdateRequestDto,
} from './media-requests.dto';
import { MediaLinksService, whatsappUrl } from './request-links';
import { REQUEST_LIMITS, assertDueDateInRange, lateByDays, nextRequestStatus, todayInBrasilia } from './request-rules';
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

/** Quem assina as ações da equipe quando o cadastro não tem nome. */
const TEAM_NAME_FALLBACK = 'Equipe de mídia';
const OPEN: MediaRequest['status'][] = ['RECEIVED', 'NEEDS_INFO'];
const STATUSES: MediaRequest['status'][] = ['RECEIVED', 'NEEDS_INFO', 'ACCEPTED', 'REJECTED', 'CANCELED'];
const BRASILIA_OFFSET = '-03:00';
const DAY_MS = 86_400_000;

const ymd = (date: Date) => date.toISOString().slice(0, 10);

/** Item da lista do painel (D10). */
export type RequestListItem = {
  id: string;
  number: number;
  title: string;
  status: MediaRequest['status'];
  urgent: boolean;
  requesterName: string;
  ministry: { id: string; name: string } | null;
  ministryOther: string | null;
  dueDate: string;
  createdAt: string;
  items: { pieceTypeName: string; quantity: number }[];
};

export type RequestStats = Record<MediaRequest['status'], number> & { urgentOpen: number };

/** `GET /requests/:id` (seção 5.2): as colunas do pedido, sem `tenantId` nem os campos do token. */
export type RequestDetailDto = {
  id: string;
  number: number;
  status: MediaRequest['status'];
  origin: string;
  urgent: boolean;
  urgentReason: string | null;
  requesterName: string;
  requesterPhone: string;
  requesterEmail: string | null;
  ministryId: string | null;
  ministryOther: string | null;
  eventId: string | null;
  title: string;
  objective: string;
  audience: string | null;
  mandatoryText: string | null;
  referenceLinks: string[];
  channels: MediaRequest['channels'];
  campaignStartDate: string | null;
  dueDate: string;
  approverName: string | null;
  approverPhone: string | null;
  approverEmail: string | null;
  triagedById: string | null;
  triagedByName: string | null;
  triagedAt: string | null;
  rejectReason: string | null;
  createdAt: string;
  updatedAt: string;
  ministry: { id: string; name: string } | null;
  event: { id: string; title: string; startsAt: string } | null;
  items: {
    id: string;
    pieceTypeId: string;
    pieceTypeName: string;
    minLeadDays: number;
    lateByDays: number;
    quantity: number;
    notes: string | null;
    answers: { label: string; value: unknown }[];
    task: {
      id: string;
      number: number;
      title: string;
      status: string;
      dueDate: string | null;
      assignee: { id: string; name: string } | null;
    } | null;
  }[];
  attachments: MediaAssetDto[];
  messages: { author: string; authorName: string; body: string; createdAt: string }[];
  trackingUrl: string;
  whatsappUrl: string;
};

const bad = (message: string) => new BadRequestException([message]);

/** `YYYY-MM-DD` → coluna `@db.Date` (meia-noite UTC). */
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

/** Resposta vazia (`undefined`, `null`, texto só com espaços) conta como não respondida. */
const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

@Injectable()
export class MediaRequestsService {
  private readonly logger = new Logger(MediaRequestsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
    private readonly links: MediaLinksService,
    private readonly pieceTypes: MediaPieceTypesService,
    private readonly notifier: MediaRequestNotifier,
    private readonly assets: MediaAssetsService,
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
  private async assertMinistryAndEvent(
    tenantId: string,
    body: Pick<RequestBodyDto, 'ministryId' | 'ministryOther' | 'eventId'>,
  ): Promise<void> {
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

  // ---------- triagem no painel (Task 7) ----------

  /**
   * Quem assina a ação: id do usuário e o nome do cadastro, aparado. Sem nome vira "Equipe de
   * mídia"; nunca o e-mail (a auditoria e a conversa aparecem para o solicitante e para a equipe).
   */
  async actorOf(user: AuthUser): Promise<{ id: string; name: string }> {
    const row = await this.prisma.adminUser.findFirst({
      where: { id: user.userId, tenantId: user.tenantId },
      select: { name: true },
    });
    return { id: user.userId, name: row?.name?.trim() || TEAM_NAME_FALLBACK };
  }

  /** Lista paginada: urgentes primeiro, depois a data pedida e o número. Padrão: `RECEIVED` e `NEEDS_INFO`. */
  async list(tenantId: string, q: ListRequestsQueryDto): Promise<Paged<RequestListItem>> {
    const search = q.q;
    const where: Prisma.MediaRequestWhereInput = {
      tenantId,
      status: { in: q.status?.length ? q.status : OPEN },
      ...(q.urgent === undefined ? {} : { urgent: q.urgent }),
      ...(q.ministryId ? { ministryId: q.ministryId } : {}),
      ...(q.dueFrom || q.dueTo
        ? {
            dueDate: {
              ...(q.dueFrom ? { gte: day(q.dueFrom) } : {}),
              ...(q.dueTo ? { lt: new Date(day(q.dueTo).getTime() + DAY_MS) } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              { requesterName: { contains: search, mode: 'insensitive' } },
              // `number` é Int de 32 bits: número maior que isso não é pedido.
              ...(/^\d{1,9}$/.test(search) ? [{ number: Number(search) }] : []),
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.mediaRequest.findMany({
        where,
        orderBy: [{ urgent: 'desc' }, { dueDate: 'asc' }, { number: 'asc' }],
        ...pageArgs(q),
      }),
      this.prisma.mediaRequest.count({ where }),
    ]);

    const ministryIds = [...new Set(rows.flatMap((r) => (r.ministryId ? [r.ministryId] : [])))];
    const [items, ministries] = await Promise.all([
      this.prisma.mediaRequestItem.findMany({
        where: { tenantId, requestId: { in: rows.map((r) => r.id) } },
        select: { requestId: true, pieceTypeName: true, quantity: true },
      }),
      this.prisma.ministry.findMany({ where: { tenantId, id: { in: ministryIds } }, select: { id: true, name: true } }),
    ]);
    const ministryOf = new Map(ministries.map((m) => [m.id, m]));
    return toPaged(
      rows.map((r) => ({
        id: r.id,
        number: r.number,
        title: r.title,
        status: r.status,
        urgent: r.urgent,
        requesterName: r.requesterName,
        ministry: r.ministryId ? (ministryOf.get(r.ministryId) ?? null) : null,
        ministryOther: r.ministryOther,
        dueDate: ymd(r.dueDate),
        createdAt: r.createdAt.toISOString(),
        items: items
          .filter((i) => i.requestId === r.id)
          .map((i) => ({ pieceTypeName: i.pieceTypeName, quantity: i.quantity })),
      })),
      total,
      q,
    );
  }

  /** Contagem por situação e os urgentes ainda em aberto. */
  async stats(tenantId: string): Promise<RequestStats> {
    const [counts, urgentOpen] = await Promise.all([
      Promise.all(STATUSES.map((status) => this.prisma.mediaRequest.count({ where: { tenantId, status } }))),
      this.prisma.mediaRequest.count({ where: { tenantId, urgent: true, status: { in: OPEN } } }),
    ]);
    return { ...(Object.fromEntries(STATUSES.map((s, n) => [s, counts[n]])) as RequestStats), urgentOpen };
  }

  async getDetail(user: AuthUser, id: string): Promise<RequestDetailDto> {
    return this.detail(user, await this.findRequest(user.tenantId, id));
  }

  /** "Novo pedido" do painel: sem anexos (D5) e sem o teto por telefone; o ator vai na auditoria. */
  async createFromPanel(user: AuthUser, dto: RequestBodyDto, now: Date = new Date()): Promise<RequestDetailDto> {
    const [tenant, actor] = await Promise.all([this.tenantOf(user), this.actorOf(user)]);
    const created = await this.create({ tenant, origin: 'PANEL', body: dto, actor, now });
    return this.getDetail(user, created.id);
  }

  /**
   * Corrige os campos do pedido ainda em triagem. Data nova passa pelo limite de 365 dias e
   * recalcula o atraso de cada peça e a urgência (D9); `urgentReason` não é exigida nem apagada.
   */
  async patch(user: AuthUser, id: string, dto: UpdateRequestDto, now: Date = new Date()): Promise<RequestDetailDto> {
    const request = await this.findRequest(user.tenantId, id);
    if (!OPEN.includes(request.status)) {
      throw new ConflictException('Só dá para corrigir um pedido que ainda está em triagem.');
    }
    const tenantId = user.tenantId;
    const touchesMinistry = dto.ministryId !== undefined || dto.ministryOther !== undefined;
    if (dto.dueDate !== undefined) assertDueDateInRange(dto.dueDate, todayInBrasilia(now));
    if (touchesMinistry || dto.eventId !== undefined) {
      await this.assertMinistryAndEvent(tenantId, {
        ministryId: dto.ministryId !== undefined ? dto.ministryId : request.ministryId,
        ministryOther: dto.ministryOther !== undefined ? dto.ministryOther : request.ministryOther,
        eventId: dto.eventId,
      });
    }

    const data: Prisma.MediaRequestUncheckedUpdateInput = {};
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const change = (key: string, prev: unknown, next: unknown, column: Prisma.MediaRequestUncheckedUpdateInput) => {
      Object.assign(data, column);
      before[key] = prev;
      after[key] = next;
    };
    if (dto.title !== undefined) change('title', request.title, dto.title, { title: dto.title });
    if (dto.campaignStartDate !== undefined) {
      change('campaignStartDate', request.campaignStartDate && ymd(request.campaignStartDate), dto.campaignStartDate, {
        campaignStartDate: dto.campaignStartDate ? day(dto.campaignStartDate) : null,
      });
    }
    if (dto.ministryId !== undefined) change('ministryId', request.ministryId, dto.ministryId, { ministryId: dto.ministryId });
    if (dto.ministryOther !== undefined) {
      change('ministryOther', request.ministryOther, dto.ministryOther, { ministryOther: dto.ministryOther });
    }
    if (dto.eventId !== undefined) change('eventId', request.eventId, dto.eventId, { eventId: dto.eventId });
    if (dto.channels !== undefined) {
      change('channels', request.channels, dto.channels ?? [], { channels: [...(dto.channels ?? [])] });
    }

    let lateBy: { id: string; lateByDays: number }[] = [];
    if (dto.dueDate !== undefined) {
      change('dueDate', ymd(request.dueDate), dto.dueDate, { dueDate: day(dto.dueDate) });
      const items = await this.prisma.mediaRequestItem.findMany({ where: { tenantId, requestId: request.id } });
      const types = await this.prisma.mediaPieceType.findMany({
        where: { tenantId, id: { in: items.map((i) => i.pieceTypeId) } },
      });
      const lead = new Map(types.map((t) => [t.id, t.minLeadDays]));
      const today = todayInBrasilia(now);
      lateBy = items.map((i) => ({ id: i.id, lateByDays: lateByDays(dto.dueDate!, lead.get(i.pieceTypeId) ?? 0, today) }));
      const urgent = lateBy.some((i) => i.lateByDays > 0);
      change('urgent', request.urgent, urgent, { urgent });
    }
    if (Object.keys(before).length === 0) return this.detail(user, request);

    const actor = await this.actorOf(user);
    await this.transition(request, data, async (tx) => {
      for (const item of lateBy) {
        await tx.mediaRequestItem.update({ where: { id: item.id, tenantId }, data: { lateByDays: item.lateByDays } });
      }
      await this.recordAudit(tx, request, actor, 'UPDATE', before, after);
    });
    return this.getDetail(user, id);
  }

  /** Pede informação: `RECEIVED` → `NEEDS_INFO`, grava a mensagem da equipe e avisa o solicitante. */
  async requestInfo(user: AuthUser, id: string, dto: RequestInfoDto): Promise<RequestDetailDto> {
    const request = await this.findRequest(user.tenantId, id);
    const next = nextRequestStatus(request.status, 'REQUEST_INFO');
    const actor = await this.actorOf(user);
    const updated = await this.transition(request, { status: next }, async (tx) => {
      await this.teamMessage(tx, request, actor, dto.message);
      await this.recordAudit(tx, request, actor, 'REQUEST_INFO', { status: request.status }, { status: next, message: dto.message });
    });
    await this.notifyAfterCommit(user, updated, (ctx) => this.notifier.infoRequested(ctx, dto.message));
    return this.getDetail(user, id);
  }

  /** Mensagem da equipe em qualquer situação: não muda o pedido nem manda e-mail. */
  async postTeamMessage(user: AuthUser, id: string, dto: MessageDto): Promise<RequestDetailDto> {
    const request = await this.findRequest(user.tenantId, id);
    const actor = await this.actorOf(user);
    await this.prisma.$transaction(async (tx) => {
      await this.teamMessage(tx, request, actor, dto.body);
      await this.recordAudit(tx, request, actor, 'MESSAGE', undefined, { body: dto.body });
    });
    return this.getDetail(user, id);
  }

  /** Recusa com motivo: o solicitante lê no link e recebe o aviso. */
  async reject(user: AuthUser, id: string, dto: RejectRequestDto): Promise<RequestDetailDto> {
    const request = await this.findRequest(user.tenantId, id);
    const next = nextRequestStatus(request.status, 'REJECT');
    const actor = await this.actorOf(user);
    const updated = await this.transition(
      request,
      { status: next, rejectReason: dto.reason, triagedById: actor.id, triagedByName: actor.name, triagedAt: new Date() },
      async (tx) => {
        await this.recordAudit(tx, request, actor, 'REJECT', { status: request.status }, { status: next, reason: dto.reason });
      },
    );
    await this.notifyAfterCommit(user, updated, (ctx) => this.notifier.rejected(ctx, dto.reason));
    return this.getDetail(user, id);
  }

  async findRequest(tenantId: string, id: string): Promise<MediaRequest> {
    const request = await this.prisma.mediaRequest.findFirst({ where: { id, tenantId } });
    if (!request) throw new NotFoundException('Pedido não encontrado.');
    return request;
  }

  private async tenantOf(user: AuthUser): Promise<Pick<Tenant, 'id' | 'slug' | 'name'>> {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: user.tenantId }, select: { name: true, slug: true } });
    // O slug vem do banco (o do JWT pode ter ficado velho); o do token só cobre linha ausente.
    const slug = tenant?.slug ?? user.tenantSlug;
    return { id: user.tenantId, slug, name: tenant?.name ?? slug };
  }

  /**
   * Aviso depois do commit: montar o contexto (leitura do banco, decifrar o token) e entregar. Nada daqui
   * rejeita: uma ação já gravada não pode virar erro por causa do e-mail.
   */
  async notifyAfterCommit(user: AuthUser, r: MediaRequest, send: (ctx: RequestMailContext) => Promise<void>): Promise<void> {
    try {
      await send(await this.mailContext(user, r));
    } catch (error) {
      this.logger.warn(`Aviso do pedido ${r.number} (tenant ${r.tenantId}) não saiu: ${error}`);
    }
  }

  async mailContext(user: AuthUser, r: MediaRequest): Promise<RequestMailContext> {
    const tenant = await this.tenantOf(user);
    return {
      tenantId: tenant.id,
      churchName: tenant.name,
      requestId: r.id,
      number: r.number,
      title: r.title,
      urgent: r.urgent,
      requesterName: r.requesterName,
      requesterEmail: r.requesterEmail,
      trackingUrl: this.links.trackingUrl(tenant.slug, this.crypto.decrypt(r.trackingTokenEnc)),
    };
  }

  /**
   * Grava `data` no pedido e roda `work` na mesma transação. A troca só vale se o pedido ainda
   * estiver na situação lida: outra ação entre a leitura e a gravação dá 409. Sem e-mail nem
   * storage aqui dentro: o aviso sai depois.
   */
  private async transition(
    request: MediaRequest,
    data: Prisma.MediaRequestUncheckedUpdateInput,
    work: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<MediaRequest> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.mediaRequest.update({
          where: { id: request.id, tenantId: request.tenantId, status: request.status },
          data,
        });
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

  teamMessage(
    tx: Prisma.TransactionClient,
    request: MediaRequest,
    actor: { id: string; name: string },
    body: string,
  ) {
    return tx.mediaRequestMessage.create({
      data: {
        tenantId: request.tenantId,
        requestId: request.id,
        author: 'TEAM',
        authorId: actor.id,
        authorName: actor.name,
        body,
      },
    });
  }

  private recordAudit(
    tx: Prisma.TransactionClient,
    request: MediaRequest,
    actor: AuditActor,
    action: string,
    before: unknown,
    after: unknown,
  ) {
    return this.audit.record(
      {
        tenantId: request.tenantId,
        actor,
        module: 'media',
        entityType: 'MediaRequest',
        entityId: request.id,
        action,
        before,
        after,
      },
      tx,
    );
  }

  /** Monta o `RequestDetailDto`: pedido, ministério, evento, peças com a demanda, anexos e conversa. */
  private async detail(user: AuthUser, request: MediaRequest): Promise<RequestDetailDto> {
    const tenantId = request.tenantId;
    const requestId = request.id;
    const [tenant, ministry, event, items, messages, files] = await Promise.all([
      this.tenantOf(user),
      request.ministryId
        ? this.prisma.ministry.findFirst({ where: { id: request.ministryId, tenantId }, select: { id: true, name: true } })
        : null,
      request.eventId
        ? this.prisma.event.findFirst({
            where: { id: request.eventId, tenantId },
            select: { id: true, title: true, date: true, timeStart: true },
          })
        : null,
      this.prisma.mediaRequestItem.findMany({ where: { tenantId, requestId } }),
      this.prisma.mediaRequestMessage.findMany({ where: { tenantId, requestId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.mediaAsset.findMany({
        where: { tenantId, requestAttachments: { some: { requestId } } },
        orderBy: { createdAt: 'asc' },
        include: MEDIA_ASSET_INCLUDE,
      }),
    ]);
    const [types, tasks] = await Promise.all([
      items.length
        ? this.prisma.mediaPieceType.findMany({ where: { tenantId, id: { in: items.map((i) => i.pieceTypeId) } } })
        : [],
      items.length
        ? this.prisma.mediaTask.findMany({ where: { tenantId, requestItemId: { in: items.map((i) => i.id) } } })
        : [],
    ]);
    const assigneeIds = [...new Set(tasks.flatMap((t) => (t.assigneeId ? [t.assigneeId] : [])))];
    const assignees = assigneeIds.length
      ? await this.prisma.adminUser.findMany({ where: { tenantId, id: { in: assigneeIds } }, select: { id: true, name: true } })
      : [];
    const typeOf = new Map(types.map((t) => [t.id, t]));
    const taskOf = new Map(tasks.map((t) => [t.requestItemId, t]));
    const assigneeOf = new Map(assignees.map((a) => [a.id, a]));

    const trackingUrl = this.links.trackingUrl(tenant.slug, this.crypto.decrypt(request.trackingTokenEnc));
    const firstName = request.requesterName.trim().split(/\s+/)[0];
    return {
      id: request.id,
      number: request.number,
      status: request.status,
      origin: request.origin,
      urgent: request.urgent,
      urgentReason: request.urgentReason,
      requesterName: request.requesterName,
      requesterPhone: request.requesterPhone,
      requesterEmail: request.requesterEmail,
      ministryId: request.ministryId,
      ministryOther: request.ministryOther,
      eventId: request.eventId,
      title: request.title,
      objective: request.objective,
      audience: request.audience,
      mandatoryText: request.mandatoryText,
      referenceLinks: request.referenceLinks,
      channels: request.channels,
      campaignStartDate: request.campaignStartDate && ymd(request.campaignStartDate),
      dueDate: ymd(request.dueDate),
      approverName: request.approverName,
      approverPhone: request.approverPhone,
      approverEmail: request.approverEmail,
      triagedById: request.triagedById,
      triagedByName: request.triagedByName,
      triagedAt: request.triagedAt?.toISOString() ?? null,
      rejectReason: request.rejectReason,
      createdAt: request.createdAt.toISOString(),
      updatedAt: request.updatedAt.toISOString(),
      ministry,
      event: event && {
        id: event.id,
        title: event.title,
        startsAt: `${formatDateOnly(event.date)}T${formatTimeOnly(event.timeStart) ?? '00:00:00'}${BRASILIA_OFFSET}`,
      },
      items: items.map((item) => {
        const type = typeOf.get(item.pieceTypeId);
        const questions = (Array.isArray(type?.extraQuestions) ? type.extraQuestions : []) as PieceTypeQuestion[];
        const labelOf = new Map(questions.map((q) => [q.key, q.label]));
        const task = taskOf.get(item.id);
        const assignee = task?.assigneeId ? assigneeOf.get(task.assigneeId) : undefined;
        return {
          id: item.id,
          pieceTypeId: item.pieceTypeId,
          pieceTypeName: item.pieceTypeName,
          minLeadDays: type?.minLeadDays ?? 0,
          lateByDays: item.lateByDays,
          quantity: item.quantity,
          notes: item.notes,
          answers: Object.entries((item.answers ?? {}) as Record<string, unknown>).map(([key, value]) => ({
            label: labelOf.get(key) ?? key,
            value,
          })),
          task: task
            ? {
                id: task.id,
                number: task.number,
                title: task.title,
                status: task.status,
                dueDate: task.dueDate ? ymd(task.dueDate) : null,
                assignee: task.assigneeId ? { id: task.assigneeId, name: assignee?.name?.trim() || TEAM_NAME_FALLBACK } : null,
              }
            : null,
        };
      }),
      attachments: await this.assets.toDtoMany(files, user),
      messages: messages.map((m) => ({
        author: m.author,
        authorName: m.authorName,
        body: m.body,
        createdAt: m.createdAt.toISOString(),
      })),
      trackingUrl,
      whatsappUrl: whatsappUrl(
        request.requesterPhone,
        `Olá, ${firstName}! Aqui é da comunicação da ${tenant.name}. Sobre o seu pedido ${request.number} (${request.title}): ${trackingUrl}`,
      ),
    };
  }
}
