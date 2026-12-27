import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { MediaApprovalDecision, MediaDeliverable, MediaTask, MediaTaskStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { MediaWorkflowSettingsService } from '../settings/media-workflow-settings.service';
import { MediaTaskHistoryService } from '../tasks/media-task-history.service';
import { lockTask } from '../tasks/task-write';
import { TasksService } from '../tasks/tasks.service';
import { ApprovalAccessService, type StepContext } from './approval-access.service';
import { ApprovalLibraryService } from './approval-library.service';
import { ApprovalLinksService } from './approval-links.service';
import { ApprovalNotifierService } from './approval-notifier.service';
import {
  assertPanelDecision,
  canDecide,
  type ChainItem,
  closeStep,
  finalAdjustItems,
  type PlannedStep,
  planSteps,
} from './approval-rules';
import { type DeliverableDto, DeliverableViewService } from './deliverable.view';
import {
  type DecisionDto,
  type PublicDecisionDto,
  type ResendLinkDto,
  type SendDeliverableDto,
  type SkipStepDto,
  VERSION_MAX_FILES,
  type WithdrawDeliverableDto,
} from './dto/approval.dto';

type Tx = Prisma.TransactionClient;
type Actor = { id: string; name: string } | null;

export type SendPreview = {
  steps: Pick<PlannedStep, 'stepOrder' | 'approverType' | 'approverName' | 'approverPhone' | 'approverEmail'>[];
  noApprovers: boolean;
};

export type PendingApproval = {
  stepId: string;
  deliverableId: string;
  task: { id: string; number: number; title: string };
  version: number;
  dueAt: Date | null;
  overdue: boolean;
};

const DAY_MS = 86_400_000;
const SENDABLE: MediaTaskStatus[] = ['IN_PROGRESS', 'CHANGES_REQUESTED', 'APPROVED'];
/** Em aprovação entra aqui só para a demanda não ficar presa: vale quando nenhuma versão espera resposta. */
const MAYBE_SENDABLE: MediaTaskStatus[] = [...SENDABLE, 'IN_APPROVAL'];
const MOVE_ATTEMPTS = 3;
const NOT_SENDABLE = 'A demanda precisa estar em produção, com ajustes ou aprovada para enviar uma versão.';
const ALREADY_SENT = 'Esta versão já foi enviada para aprovação.';
const NOT_LIVE = 'Esta versão não está mais em aprovação.';
const ANSWERED = 'Esta etapa já foi respondida.';

/** O caminho da versão: enviar, responder, pular, retirar e reenviar o link. */
@Injectable()
export class ApprovalFlowService {
  private readonly logger = new Logger(ApprovalFlowService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ApprovalAccessService,
    private readonly view: DeliverableViewService,
    private readonly links: ApprovalLinksService,
    private readonly notifier: ApprovalNotifierService,
    private readonly library: ApprovalLibraryService,
    private readonly history: MediaTaskHistoryService,
    private readonly workflow: MediaWorkflowSettingsService,
    private readonly tasks: TasksService,
    private readonly audit: AuditService,
  ) {}

  /** Quem vai aprovar, antes de enviar (D7). Contato só para a coordenação. */
  async preview(user: AuthUser, taskId: string, did: string): Promise<SendPreview> {
    const task = await this.access.loadTask(user, taskId, 'touch');
    await this.draftOrThrow(task, did);
    const { isAdmin } = this.access.viewerOf(user, task);
    const steps = await this.plan(task);
    return {
      steps: steps.map((s) => ({
        stepOrder: s.stepOrder,
        approverType: s.approverType,
        approverName: s.approverName,
        approverPhone: isAdmin ? s.approverPhone : null,
        approverEmail: isAdmin ? s.approverEmail : null,
      })),
      noApprovers: steps.length === 0,
    };
  }

  /** Trava a versão e abre a primeira etapa; sem aprovadores, a versão já sai aprovada (D3). */
  async send(user: AuthUser, taskId: string, did: string, dto: SendDeliverableDto): Promise<DeliverableDto> {
    const task = await this.access.loadTask(user, taskId, 'touch');
    if (!MAYBE_SENDABLE.includes(task.status)) throw new ConflictException(NOT_SENDABLE);
    const draft = await this.draftOrThrow(task, did);
    const actor = await this.access.actor(user);
    const steps = await this.plan(task, dto.requesterApprover);
    const { approvalDueDays, maxRoundsBeforeAlert } = await this.workflow.get(task.tenantId);
    const collectionId = steps.length === 0 ? await this.library.prepare(task) : null;
    const now = new Date();

    const sent = await this.prisma.$transaction(async (tx) => {
      const current = await this.locked(tx, task, MAYBE_SENDABLE, NOT_SENDABLE);
      if (current.status === 'IN_APPROVAL' && (await this.awaitsAnswer(tx, task))) throw new ConflictException(NOT_SENDABLE);
      const { count } = await tx.mediaDeliverable.updateMany({
        where: { id: did, tenantId: task.tenantId, sentForApprovalAt: null },
        data: { sentForApprovalAt: now },
      });
      if (count !== 1) throw new ConflictException(ALREADY_SENT);
      await this.assertReady(tx, draft);
      await this.supersede(tx, draft, now);

      const ids: string[] = [];
      for (const [i, step] of steps.entries()) {
        const opening = i === 0 ? this.opening(step, now, approvalDueDays) : {};
        const data = { tenantId: task.tenantId, deliverableId: did, ...step, ...opening };
        ids.push((await tx.mediaApprovalStep.create({ data, select: { id: true } })).id);
      }
      const openStepId = ids.length > 0 ? ids[0] : null;
      const round = current.approvalRound + (openStepId ? 1 : 0);
      if (openStepId) {
        await tx.mediaTask.updateMany({ where: { id: task.id, tenantId: task.tenantId }, data: { approvalRound: round } });
      }
      if (collectionId) await this.approve(tx, current, did, 'APPROVED', collectionId, now);

      const meta = { deliverableId: did, version: draft.version, round, stepCount: steps.length, noApprovers: steps.length === 0 };
      await this.history.record(tx, { ...this.ref(task), kind: 'SENT_FOR_APPROVAL', meta, actor });
      await this.record(tx, task, did, actor, 'SEND', meta);
      return { openStepId, alert: openStepId !== null && (await this.alertRounds(tx, task, round, maxRoundsBeforeAlert)) };
    });

    const moved = await this.move(task, sent.openStepId ? 'IN_APPROVAL' : 'APPROVED', draft);
    if (sent.openStepId && !moved) {
      // Fora de "Em aprovação" ninguém consegue responder: chamar o aprovador agora só daria um link fechado.
      throw new ServiceUnavailableException(
        'A versão foi enviada, mas o cartão não mudou de coluna. Peça à coordenação para movê-lo para "Em aprovação" e reenvie o link.',
      );
    }
    await (sent.openStepId ? this.notifier.stepOpened(sent.openStepId) : this.notifier.versionApproved(did));
    if (sent.alert) await this.notifier.roundsAlert(task.id);
    return this.fresh(user, task, did);
  }

  /** Resposta de quem está logado: o aprovador da etapa ou a coordenação (inclusive em nome do solicitante). */
  async decideFromPanel(user: AuthUser, stepId: string, dto: DecisionDto): Promise<DeliverableDto> {
    const ctx = await this.visibleStep(user, stepId);
    assertPanelDecision(ctx.step, this.access.viewerOf(user, ctx.task), dto);
    await this.decide(ctx, dto, await this.access.actor(user), dto.onBehalf === true);
    return this.fresh(user, ctx.task, ctx.version.id);
  }

  /** Resposta pelo link; o token já foi conferido por quem chama. */
  async decideFromLink(stepId: string, dto: PublicDecisionDto): Promise<void> {
    const ctx = await this.access.stepContext(stepId);
    if (ctx.step.approverType !== 'REQUESTER') throw new NotFoundException('Etapa não encontrada.');
    await this.decide(ctx, dto, null, false);
  }

  /** Só a coordenação. Pular não conta como resposta (D4). */
  async skip(user: AuthUser, stepId: string, dto: SkipStepDto): Promise<DeliverableDto> {
    const ctx = await this.visibleStep(user, stepId);
    if (!this.access.viewerOf(user, ctx.task).isAdmin) throw new ForbiddenException('Só a coordenação pula uma etapa.');
    this.assertLive(ctx);
    const actor = await this.access.actor(user);
    await this.close(ctx, 'SKIPPED', actor, {
      data: { status: 'SKIPPED', skipReason: dto.reason, decidedById: actor.id, decidedByName: actor.name },
      kind: 'STEP_SKIPPED',
      action: 'SKIP',
      meta: { approverName: ctx.step.approverName, reason: dto.reason },
    });
    return this.fresh(user, ctx.task, ctx.version.id);
  }

  async withdraw(user: AuthUser, taskId: string, did: string, dto: WithdrawDeliverableDto): Promise<DeliverableDto> {
    const task = await this.access.loadTask(user, taskId, 'touch');
    const version = await this.versionOrThrow(task, did);
    if ((await this.access.stateOf(version)) !== 'IN_APPROVAL') throw new ConflictException(NOT_LIVE);
    const actor = await this.access.actor(user);
    const now = new Date();
    const status = await this.prisma.$transaction(async (tx) => {
      const current = await this.locked(tx, task);
      const { count } = await tx.mediaDeliverable.updateMany({
        where: { id: did, tenantId: task.tenantId, finalDecision: null, withdrawnAt: null },
        data: { withdrawnAt: now },
      });
      if (count !== 1) throw new ConflictException(NOT_LIVE);
      await this.skipPending(tx, task.tenantId, [did], now);
      const meta = { deliverableId: did, version: version.version, ...(dto.reason ? { reason: dto.reason } : {}) };
      await this.history.record(tx, { ...this.ref(task), kind: 'WITHDRAWN', meta, actor });
      await this.record(tx, task, did, actor, 'WITHDRAW', meta);
      return current.status;
    });
    if (status === 'IN_APPROVAL') await this.move({ ...task, status }, 'IN_PROGRESS', version);
    return this.fresh(user, task, did);
  }

  /** Link novo para a etapa externa aberta: o endereço antigo deixa de existir. O prazo não muda. */
  async resend(
    user: AuthUser,
    stepId: string,
    dto: ResendLinkDto,
  ): Promise<{ approvalUrl: string; whatsappUrl: string | null }> {
    const ctx = await this.visibleStep(user, stepId);
    const { step, task, version } = ctx;
    if (!this.access.viewerOf(user, task).canTouch) {
      throw new ForbiddenException('Só o responsável ou a equipe de mídia reenvia o link.');
    }
    if (!canDecide(step, { taskStatus: task.status, state: ctx.state }, 'LINK')) {
      throw new ConflictException('Só a etapa aberta do solicitante tem link para reenviar.');
    }
    const actor = await this.access.actor(user);
    const { tokenHash, tokenEnc } = this.links.issue();
    const phone = dto.phone === undefined ? step.approverPhone : dto.phone;
    await this.prisma.$transaction(async (tx) => {
      await this.locked(tx, task, ['IN_APPROVAL'], NOT_LIVE);
      const { count } = await tx.mediaApprovalStep.updateMany({
        where: { id: step.id, tenantId: step.tenantId, status: 'OPEN' },
        data: {
          tokenHash,
          tokenEnc,
          approverName: dto.name ?? step.approverName,
          approverPhone: phone,
          approverEmail: dto.email === undefined ? step.approverEmail : dto.email,
        },
      });
      if (count !== 1) throw new ConflictException(ANSWERED);
      const meta = { deliverableId: version.id, version: version.version, stepId: step.id, stepOrder: step.stepOrder };
      await this.history.record(tx, { ...this.ref(task), kind: 'LINK_RESENT', meta, actor });
      await this.record(tx, task, version.id, actor, 'SEND', { ...meta, resend: true });
    });
    await this.notifier.stepOpened(step.id);
    const tenant = await this.prisma.tenant.findUnique({ where: { id: task.tenantId }, select: { slug: true } });
    if (!tenant) throw new NotFoundException('Igreja não encontrada.');
    const approvalUrl = this.links.urlOf(tenant.slug, tokenEnc);
    return { approvalUrl, whatsappUrl: this.links.whatsappOf(phone, approvalUrl, { taskTitle: task.title, version: version.version }) };
  }

  /** Etapas abertas que quem está logado responde: as dele e, para a coordenação, as dela. A mais urgente primeiro. */
  async pending(user: AuthUser, now: Date = new Date()): Promise<PendingApproval[]> {
    const tenantId = user.tenantId;
    const { isAdmin } = this.access.viewerOf(user, { assigneeId: null });
    const steps = await this.prisma.mediaApprovalStep.findMany({
      where: {
        tenantId,
        status: 'OPEN',
        OR: [
          { approverType: 'USER', approverUserId: user.userId },
          ...(isAdmin ? [{ approverType: 'COORDINATION' as const }] : []),
        ],
      },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
    });
    const versions = await this.prisma.mediaDeliverable.findMany({
      where: { tenantId, id: { in: steps.map((s) => s.deliverableId) } },
      select: { id: true, version: true, taskId: true },
    });
    const tasks = await this.prisma.mediaTask.findMany({
      where: { tenantId, status: 'IN_APPROVAL', id: { in: versions.map((v) => v.taskId) } },
      select: { id: true, number: true, title: true },
    });
    return steps.flatMap((s) => {
      const version = versions.find((v) => v.id === s.deliverableId);
      const task = version && tasks.find((t) => t.id === version.taskId);
      if (!version || !task) return [];
      const overdue = s.dueAt !== null && s.dueAt < now;
      return [{ stepId: s.id, deliverableId: version.id, task: { id: task.id, number: task.number, title: task.title }, version: version.version, dueAt: s.dueAt, overdue }];
    });
  }

  // ---------- resposta e pulo ----------

  private async decide(ctx: StepContext, dto: PublicDecisionDto, actor: Actor, onBehalf: boolean): Promise<void> {
    this.assertLive(ctx);
    const { step } = ctx;
    const note = dto.note?.trim() || null;
    if (dto.decision !== 'APPROVED' && !note) {
      const comment = await this.prisma.mediaAnnotation.findFirst({
        where: { tenantId: step.tenantId, stepId: step.id },
        select: { id: true },
      });
      if (!comment) throw new BadRequestException('Diga o que ajustar: escreva uma observação ou marque um ponto no arquivo.');
    }
    await this.close(ctx, dto.decision, actor, {
      data: {
        status: 'DECIDED',
        decision: dto.decision,
        decisionNote: note,
        decidedById: actor?.id ?? null,
        decidedByName: actor?.name ?? null,
        decidedOnBehalf: onBehalf,
      },
      kind: 'DECISION',
      action: dto.decision === 'CHANGES_REQUESTED' ? 'REQUEST_CHANGES' : 'APPROVE',
      meta: { decision: dto.decision, via: actor ? 'PANEL' : 'LINK', approverName: step.approverName, onBehalf },
    });
  }

  private assertLive({ step, task, state }: StepContext): void {
    if (step.status === 'WAITING') throw new ConflictException('Esta etapa ainda não está aberta.');
    if (step.status === 'DECIDED') throw new ConflictException(ANSWERED);
    if (step.status !== 'OPEN' || state !== 'IN_APPROVAL' || task.status !== 'IN_APPROVAL') throw new ConflictException(NOT_LIVE);
  }

  /** Fecha a etapa aberta e segue: abre a próxima ou encerra a versão. */
  private async close(
    ctx: StepContext,
    as: MediaApprovalDecision | 'SKIPPED',
    actor: Actor,
    input: {
      data: Prisma.MediaApprovalStepUncheckedUpdateManyInput;
      kind: string;
      action: string;
      meta: Record<string, unknown>;
    },
  ): Promise<void> {
    const { step, steps, task, version } = ctx;
    const { tenantId } = task;
    const plan = closeStep(steps, step.id, as);
    const collectionId = plan.final && plan.final !== 'CHANGES_REQUESTED' ? await this.library.prepare(task) : null;
    const { approvalDueDays } = await this.workflow.get(tenantId);
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      const current = await this.locked(tx, task, ['IN_APPROVAL'], NOT_LIVE);
      const { count } = await tx.mediaApprovalStep.updateMany({
        where: { id: step.id, tenantId, status: 'OPEN' },
        data: { ...input.data, decidedAt: now },
      });
      if (count !== 1) throw new ConflictException(ANSWERED);
      if (as === 'APPROVED_WITH_NOTES') await this.addAdjustItems(tx, ctx, (input.data.decisionNote as string | null) ?? undefined);

      const next = steps.find((s) => s.id === plan.openStepId);
      if (next) await tx.mediaApprovalStep.update({ where: { id: next.id }, data: this.opening(next, now, approvalDueDays) });
      if (plan.skipStepIds.length > 0) await this.skipPending(tx, tenantId, [version.id], now);
      if (collectionId && plan.final) await this.approve(tx, current, version.id, plan.final, collectionId, now);
      else if (plan.final) await this.finish(tx, version.id, plan.final, now);

      const meta = { deliverableId: version.id, version: version.version, stepId: step.id, stepOrder: step.stepOrder, ...input.meta };
      await this.history.record(tx, { ...this.ref(task), kind: input.kind, meta, actor });
      await this.record(tx, task, version.id, actor, input.action, meta);
    });

    if (plan.final) await this.move(task, plan.final === 'CHANGES_REQUESTED' ? 'CHANGES_REQUESTED' : 'APPROVED', version);
    if (plan.openStepId) await this.notifier.stepOpened(plan.openStepId);
    else if (plan.final === 'CHANGES_REQUESTED') await this.notifier.changesRequested(version.id, step.id);
    else await this.notifier.versionApproved(version.id);
  }

  /** "Aprovar com ajuste" não volta para aprovação: os ajustes viram itens no fim do checklist (D12). */
  private async addAdjustItems(tx: Tx, { step, task }: StepContext, note: string | undefined): Promise<void> {
    const comments = await tx.mediaAnnotation.findMany({
      where: { tenantId: task.tenantId, stepId: step.id, resolvedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { body: true },
    });
    const items = finalAdjustItems(note, comments.map((c) => c.body));
    if (items.length === 0) return;
    const last = await tx.mediaTaskChecklistItem.aggregate({ where: { taskId: task.id }, _max: { sortOrder: true } });
    const from = (last._max.sortOrder ?? -1) + 1;
    await tx.mediaTaskChecklistItem.createMany({
      data: items.map((text, i) => ({ tenantId: task.tenantId, taskId: task.id, text, sortOrder: from + i })),
    });
  }

  // ---------- peças comuns, dentro da transação ----------

  /** Segura a demanda até o fim: envio, resposta e retirada acontecem um por vez. Relê a situação dela. */
  private async locked(tx: Tx, task: MediaTask, allowed?: MediaTaskStatus[], message?: string): Promise<MediaTask> {
    await lockTask(tx, task.id);
    const current = await tx.mediaTask.findFirst({ where: { id: task.id, tenantId: task.tenantId } });
    if (!current) throw new NotFoundException('Demanda não encontrada.');
    if (allowed && !allowed.includes(current.status)) throw new ConflictException(message);
    return current;
  }

  /** O que a etapa ganha ao abrir: prazo e, na externa, o link. */
  private opening(step: Pick<PlannedStep, 'approverType'>, now: Date, dueDays: number) {
    const link = step.approverType === 'REQUESTER' ? this.links.issue() : null;
    return {
      status: 'OPEN' as const,
      dueAt: new Date(now.getTime() + dueDays * DAY_MS),
      ...(link ? { tokenHash: link.tokenHash, tokenEnc: link.tokenEnc } : {}),
    };
  }

  private async skipPending(tx: Tx, tenantId: string, deliverableIds: string[], now: Date): Promise<void> {
    await tx.mediaApprovalStep.updateMany({
      where: { tenantId, deliverableId: { in: deliverableIds }, status: { in: ['OPEN', 'WAITING'] } },
      data: { status: 'SKIPPED', decidedAt: now },
    });
  }

  /** Versão que ficou em aprovação enquanto a demanda voltou para produção: a nova toma o lugar dela. */
  private async supersede(tx: Tx, draft: MediaDeliverable, now: Date): Promise<void> {
    const stale = await tx.mediaDeliverable.findMany({
      where: {
        tenantId: draft.tenantId,
        taskId: draft.taskId,
        id: { not: draft.id },
        sentForApprovalAt: { not: null },
        finalDecision: null,
        withdrawnAt: null,
      },
      select: { id: true },
    });
    if (stale.length > 0) await this.skipPending(tx, draft.tenantId, stale.map((v) => v.id), now);
  }

  private async finish(tx: Tx, did: string, finalDecision: MediaApprovalDecision, now: Date): Promise<void> {
    await tx.mediaDeliverable.update({ where: { id: did }, data: { finalDecision, decidedAt: now } });
  }

  private async approve(
    tx: Tx,
    task: MediaTask,
    did: string,
    final: MediaApprovalDecision,
    collectionId: string,
    now: Date,
  ): Promise<void> {
    await this.finish(tx, did, final, now);
    await this.library.enter(tx, { task, deliverableId: did, collectionId, now });
  }

  /** Conferido depois da reivindicação: o rascunho não muda mais. */
  private async assertReady(tx: Tx, draft: MediaDeliverable): Promise<void> {
    const files = await tx.mediaDeliverableFile.findMany({
      where: { tenantId: draft.tenantId, deliverableId: draft.id },
      select: { assetId: true },
    });
    if (files.length === 0 || files.length > VERSION_MAX_FILES) {
      throw new ConflictException(`A versão precisa ter de 1 a ${VERSION_MAX_FILES} arquivos.`);
    }
    const ready = await tx.mediaAsset.count({
      where: { tenantId: draft.tenantId, id: { in: files.map((f) => f.assetId) }, status: 'ACTIVE' },
    });
    if (ready !== files.length) throw new ConflictException('Ainda há arquivo sendo processado ou com falha.');
  }

  /** Uma vez por demanda. */
  private async alertRounds(tx: Tx, task: MediaTask, round: number, limit: number): Promise<boolean> {
    if (round < limit) return false;
    const where = { ...this.ref(task), kind: 'ROUNDS_ALERT' };
    if (await tx.mediaTaskEvent.findFirst({ where, select: { id: true } })) return false;
    await this.history.record(tx, { ...where, meta: { round }, actor: null });
    return true;
  }

  // ---------- leitura ----------

  private async plan(task: MediaTask, override?: SendDeliverableDto['requesterApprover']): Promise<PlannedStep[]> {
    const { tenantId } = task;
    const [pieceType, request] = await Promise.all([
      task.pieceTypeId
        ? this.prisma.mediaPieceType.findFirst({ where: { id: task.pieceTypeId, tenantId }, select: { approvalChain: true } })
        : null,
      task.requestId ? this.prisma.mediaRequest.findFirst({ where: { id: task.requestId, tenantId } }) : null,
    ]);
    const chain = pieceType ? (pieceType.approvalChain as ChainItem[]) : null;
    const userIds = (chain ?? []).flatMap((item) => item.userId ?? []);
    const users = userIds.length
      ? await this.prisma.adminUser.findMany({
          where: { tenantId, status: 'ACTIVE', id: { in: userIds } },
          select: { id: true, name: true, email: true },
        })
      : [];
    return planSteps({ chain, request, activeUsers: new Map(users.map((u) => [u.id, u])), override });
  }

  private async versionOrThrow(task: MediaTask, did: string): Promise<MediaDeliverable> {
    const row = await this.prisma.mediaDeliverable.findFirst({ where: { id: did, tenantId: task.tenantId, taskId: task.id } });
    if (!row) throw new NotFoundException('Versão não encontrada.');
    return row;
  }

  private async draftOrThrow(task: MediaTask, did: string): Promise<MediaDeliverable> {
    const row = await this.versionOrThrow(task, did);
    if (row.sentForApprovalAt) throw new ConflictException(ALREADY_SENT);
    return row;
  }

  /** De outra igreja, ou de demanda que a pessoa não vê: 404. */
  private async visibleStep(user: AuthUser, stepId: string): Promise<StepContext> {
    const ctx = await this.access.stepContext(stepId, user.tenantId);
    await this.access.loadTask(user, ctx.task.id, 'see');
    return ctx;
  }

  private async fresh(user: AuthUser, task: MediaTask, did: string): Promise<DeliverableDto> {
    return this.view.one(await this.access.loadTask(user, task.id, 'see'), did, user);
  }

  private ref(task: MediaTask) {
    return { tenantId: task.tenantId, taskId: task.id };
  }

  /** Auditoria da versão, na transação da alteração. */
  private record(tx: Tx, task: MediaTask, did: string, actor: Actor, action: string, meta: Record<string, unknown>): Promise<void> {
    return this.audit.record(
      { tenantId: task.tenantId, actor, module: 'media', entityType: 'MediaDeliverable', entityId: did, action, meta: { ...meta, taskId: task.id } },
      tx,
    );
  }

  /** Há etapa aberta em alguma versão da demanda. */
  private async awaitsAnswer(tx: Tx, task: MediaTask): Promise<boolean> {
    const versions = await tx.mediaDeliverable.findMany({ where: this.ref(task), select: { id: true } });
    const open = await tx.mediaApprovalStep.findFirst({
      where: { tenantId: task.tenantId, status: 'OPEN', deliverableId: { in: versions.map((v) => v.id) } },
      select: { id: true },
    });
    return open !== null;
  }

  /** Depois do commit: o que foi gravado fica. Tenta mais de uma vez; `false` se o cartão não mudou de coluna. */
  private async move(task: MediaTask, to: MediaTaskStatus, version: MediaDeliverable): Promise<boolean> {
    if (task.status === to) return true;
    for (let attempt = 1; ; attempt++) {
      try {
        await this.tasks.systemMove(task.id, to, { deliverableId: version.id, version: version.version });
        return true;
      } catch (error) {
        this.logger.error(`A demanda ${task.id} não foi para ${to} depois da versão ${version.version} (tentativa ${attempt}): ${error}`);
        if (attempt === MOVE_ATTEMPTS) return false;
        await new Promise((resolve) => setTimeout(resolve, attempt * 200));
      }
    }
  }
}
