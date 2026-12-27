import { Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { MediaRuleTrigger, type MediaRule, type MediaTaskStatus, type Prisma } from '@prisma/client';
import { pageArgs, type Paged, toPaged } from '../../../common/pagination';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { brDay } from '../insights/br-time';
import { OPEN_STATUSES } from '../insights/task-statuses';
import { MediaTeamService } from '../settings/media-team.service';
import { MediaWorkflowSettingsService } from '../settings/media-workflow-settings.service';
import { BOARD_COLUMNS, type BoardColumn } from '../tasks/task-transitions';
import { MediaJobsService } from '../worker/media-jobs.service';
import type { CreateRuleDto, RuleRunsQueryDto, UpdateRuleDto } from './dto/rule.dto';
import { loadCandidates } from './rule-candidates';
import { matchesConditions, timeKey } from './rule-matching';
import { recipientsOfTask } from './rule-recipients';
import {
  fromRuleShape,
  MAX_RULES,
  mergeRule,
  type NotifyParams,
  type RuleInput,
  type RuleShape,
  SORT_STEP,
  toRuleShape,
} from './rule-shape';

export const RULE_JOB = 'RUN_TASK_RULES';
/** Tempo para a transação de quem mexeu na demanda fechar antes de o job procurar o acontecimento. */
export const RULE_JOB_DELAY_MS = 5_000;

const ENTITY = 'MediaRule';
const SAMPLE_MAX = 20;
const DAY_MS = 86_400_000;

export type TaskEventInput = {
  id: string;
  tenantId: string;
  taskId: string;
  kind: string;
  fromStatus: MediaTaskStatus | null;
  toStatus: MediaTaskStatus | null;
  meta?: Record<string, unknown> | null;
};

export type EventTrigger =
  | { trigger: 'TASK_CREATED' }
  | { trigger: 'TASK_MOVED'; toStatus: BoardColumn };

const isColumn = (s: MediaTaskStatus): s is BoardColumn => (BOARD_COLUMNS as readonly MediaTaskStatus[]).includes(s);

/** O gatilho deste acontecimento. O que uma regra fez não dispara regra. */
export function triggerOf(e: Pick<TaskEventInput, 'kind' | 'fromStatus' | 'toStatus' | 'meta'>): EventTrigger | null {
  if (e.meta?.ruleId) return null;
  if (e.kind === 'CREATED') return { trigger: 'TASK_CREATED' };
  if (!e.toStatus || e.toStatus === e.fromStatus || !isColumn(e.toStatus)) return null;
  return { trigger: 'TASK_MOVED', toStatus: e.toStatus };
}

export type RuleDto = Omit<
  { [K in keyof RuleInput]-?: Exclude<RuleInput[K], undefined> },
  'pieceTypeIds' | 'ministryIds' | 'assignUserId'
> & {
  id: string;
  pieceTypes: { id: string; name: string; active: boolean }[];
  ministries: { id: string; name: string }[];
  assignUser: { id: string; name: string; inTeam: boolean } | null;
  disabledReason: string | null;
  sortOrder: number;
  lastRunAt: Date | null;
  runsLast30Days: number;
  createdAt: Date;
};

export type RulePreview = { matchingNow: number; sample: { id: string; number: number; title: string }[] };

export type RuleRunDto = {
  id: string;
  rule: { id: string; name: string };
  /** Demanda apagada: `number` e `title` nulos. */
  task: { id: string; number: number | null; title: string | null };
  outcome: 'APPLIED' | 'SKIPPED' | 'FAILED';
  detail: string | null;
  createdAt: Date;
};

const refuse = (message: string) => new UnprocessableEntityException(message);
const jsonOf = (shape: RuleShape) => ({
  name: shape.name,
  trigger: shape.trigger,
  triggerParams: shape.triggerParams as Prisma.InputJsonObject,
  conditions: shape.conditions as Prisma.InputJsonObject,
  action: shape.action,
  actionParams: shape.actionParams as Prisma.InputJsonObject,
  active: shape.active,
});

/**
 * Cadastro das regras automáticas, prévia, execuções e a porta de entrada dos acontecimentos.
 * O registrador do histórico depende deste serviço: por isso ele não pode depender do histórico.
 */
@Injectable()
export class MediaRulesService {
  private readonly logger = new Logger(MediaRulesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly team: MediaTeamService,
    private readonly workflow: MediaWorkflowSettingsService,
    private readonly jobs: MediaJobsService,
  ) {}

  /** Põe na fila o job das regras, se a igreja tem alguma ativa para o gatilho. Nunca rejeita. */
  async onTaskEvent(event: TaskEventInput): Promise<void> {
    try {
      const found = triggerOf(event);
      if (!found) return;
      const where = { tenantId: event.tenantId, active: true, trigger: found.trigger };
      if ((await this.prisma.mediaRule.count({ where })) === 0) return;
      await this.jobs.enqueue({
        tenantId: event.tenantId,
        type: RULE_JOB,
        payload: { eventId: event.id },
        runAfter: new Date(Date.now() + RULE_JOB_DELAY_MS),
      });
    } catch (error) {
      this.logger.error(`Regras não avisadas do acontecimento ${event.id} (tenant ${event.tenantId}): ${error}`);
    }
  }

  async list(tenantId: string): Promise<RuleDto[]> {
    return this.toDtos(tenantId, await this.findAll(tenantId));
  }

  async create(user: AuthUser, dto: CreateRuleDto): Promise<RuleDto> {
    const { tenantId } = user;
    const shape = toRuleShape(dto);
    await this.assertReferences(tenantId, dto);
    const author = await this.prisma.adminUser.findFirst({
      where: { id: user.userId, tenantId },
      select: { name: true, email: true },
    });
    const rule = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, tenantId);
      if ((await tx.mediaRule.count({ where: { tenantId } })) >= MAX_RULES) {
        throw refuse(`A igreja já tem ${MAX_RULES} regras. Apague uma para criar outra.`);
      }
      const { _max } = await tx.mediaRule.aggregate({ where: { tenantId }, _max: { sortOrder: true } });
      const created = await tx.mediaRule.create({
        data: {
          tenantId,
          ...jsonOf(shape),
          sortOrder: (_max.sortOrder ?? 0) + SORT_STEP,
          createdById: user.userId,
          createdByName: author?.name?.trim() || author?.email || null,
        },
      });
      await this.auditRule(tx, user, created.id, 'CREATE', { after: created });
      return created;
    });
    return this.toDto(tenantId, rule);
  }

  /** Campo ausente não muda. Regra que ficou sem chão ainda pode ser renomeada ou desligada. */
  async update(user: AuthUser, id: string, dto: UpdateRuleDto): Promise<RuleDto> {
    const { tenantId } = user;
    const before = await this.getOrThrow(tenantId, id);
    const current = fromRuleShape(before);
    const next = mergeRule(current, dto as Partial<RuleInput>);
    const shape = toRuleShape(next);
    const added = (now?: string[] | null, old?: string[] | null) => now?.filter((x) => !old?.includes(x));
    await this.assertReferences(tenantId, {
      pieceTypeIds: added(next.pieceTypeIds, current.pieceTypeIds),
      ministryIds: added(next.ministryIds, current.ministryIds),
      assignUserId: next.assignUserId !== current.assignUserId || dto.active ? next.assignUserId : null,
    });
    const after = await this.prisma.$transaction(async (tx) => {
      const data = { ...jsonOf(shape), ...(dto.active ? { disabledReason: null } : {}) };
      const updated = await tx.mediaRule.update({ where: { id }, data });
      await this.auditRule(tx, user, id, 'UPDATE', { before, after: updated });
      return updated;
    });
    return this.toDto(tenantId, after);
  }

  async remove(user: AuthUser, id: string): Promise<{ ok: true }> {
    const before = await this.getOrThrow(user.tenantId, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.mediaRule.delete({ where: { id } });
      await this.auditRule(tx, user, id, 'DELETE', { before });
    });
    return { ok: true };
  }

  /** `ids` tem de ser exatamente as regras da igreja. */
  async reorder(user: AuthUser, ids: string[]): Promise<RuleDto[]> {
    const { tenantId } = user;
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, tenantId);
      const current = await tx.mediaRule.findMany({ where: { tenantId }, select: { id: true, sortOrder: true } });
      const orderOf = new Map(current.map((r) => [r.id, r.sortOrder]));
      if (ids.length !== orderOf.size || new Set(ids).size !== ids.length || ids.some((id) => !orderOf.has(id))) {
        throw refuse('A lista mudou. Atualize a página e ordene de novo.');
      }
      for (const [n, id] of ids.entries()) {
        const sortOrder = (n + 1) * SORT_STEP;
        if (orderOf.get(id) !== sortOrder) await tx.mediaRule.update({ where: { id }, data: { sortOrder } });
      }
      const old = [...current].sort((a, b) => a.sortOrder - b.sortOrder).map((r) => r.id);
      await this.auditRule(tx, user, tenantId, 'UPDATE', { before: { ids: old }, after: { ids }, meta: { reorder: true } });
    });
    return this.list(tenantId);
  }

  /** Em quais demandas a regra valeria agora. Não grava nem envia nada. */
  async preview(tenantId: string, dto: CreateRuleDto, now: Date = new Date()): Promise<RulePreview> {
    const shape = toRuleShape(dto);
    const byTime = shape.trigger === 'TASK_STALE' || shape.trigger === 'PUBLISH_DATE';
    const statuses = byTime ? [shape.triggerParams.status ?? ('APPROVED' as const)] : OPEN_STATUSES;
    let found = (await loadCandidates(this.prisma, tenantId, statuses)).filter((t) => matchesConditions(shape.conditions, t));
    if (byTime) {
      const [team, { notifyEmails }] = await Promise.all([this.team.list(tenantId), this.workflow.get(tenantId)]);
      const rule = { trigger: shape.trigger, params: shape.triggerParams };
      const at = { instant: now, today: brDay(now) };
      const church = { team, coordination: notifyEmails };
      found = found.filter(
        (t) => timeKey(rule, t, at) && recipientsOfTask(shape.actionParams as NotifyParams, t, church).length > 0,
      );
    }
    const sample = found.slice(0, SAMPLE_MAX).map(({ id, number, title }) => ({ id, number, title }));
    return { matchingNow: found.length, sample };
  }

  async runs(tenantId: string, q: RuleRunsQueryDto): Promise<Paged<RuleRunDto>> {
    const where = {
      tenantId,
      ...(q.ruleId ? { ruleId: q.ruleId } : {}),
      ...(q.outcome ? { outcome: q.outcome } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.mediaRuleRun.count({ where }),
      this.prisma.mediaRuleRun.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...pageArgs(q) }),
    ]);
    const ids = (key: 'ruleId' | 'taskId') => ({ in: [...new Set(rows.map((r) => r[key]))] });
    const [rules, tasks] = await Promise.all([
      this.prisma.mediaRule.findMany({ where: { tenantId, id: ids('ruleId') }, select: { id: true, name: true } }),
      this.prisma.mediaTask.findMany({
        where: { tenantId, id: ids('taskId') },
        select: { id: true, number: true, title: true },
      }),
    ]);
    const items = rows.map((r): RuleRunDto => {
      const task = tasks.find((t) => t.id === r.taskId);
      return {
        id: r.id,
        rule: { id: r.ruleId, name: rules.find((x) => x.id === r.ruleId)?.name ?? '' },
        task: { id: r.taskId, number: task?.number ?? null, title: task?.title ?? null },
        outcome: r.outcome,
        detail: r.detail,
        createdAt: r.createdAt,
      };
    });
    return toPaged(items, total, q);
  }

  private findAll(tenantId: string): Promise<MediaRule[]> {
    return this.prisma.mediaRule.findMany({ where: { tenantId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  }

  private async getOrThrow(tenantId: string, id: string): Promise<MediaRule> {
    const rule = await this.prisma.mediaRule.findFirst({ where: { id, tenantId } });
    if (!rule) throw new NotFoundException('Regra não encontrada.');
    return rule;
  }

  /** Uma criação ou ordenação por vez em cada igreja: o limite e a ordem são conferidos sob a trava. */
  private async lock(tx: Prisma.TransactionClient, tenantId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'media-rule-' + tenantId}))`;
  }

  private async assertReferences(
    tenantId: string,
    ref: Pick<RuleInput, 'pieceTypeIds' | 'ministryIds' | 'assignUserId'>,
  ): Promise<void> {
    if (ref.assignUserId && !(await this.team.has(tenantId, ref.assignUserId))) {
      throw refuse('A pessoa escolhida não está na equipe de mídia.');
    }
    if (ref.pieceTypeIds?.length) {
      const where = { tenantId, id: { in: ref.pieceTypeIds } };
      if ((await this.prisma.mediaPieceType.count({ where })) !== ref.pieceTypeIds.length) {
        throw refuse('Um dos tipos de peça não existe mais.');
      }
    }
    if (ref.ministryIds?.length) {
      const where = { tenantId, id: { in: ref.ministryIds } };
      if ((await this.prisma.ministry.count({ where })) !== ref.ministryIds.length) {
        throw refuse('Um dos ministérios não existe mais.');
      }
    }
  }

  private auditRule(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    entityId: string,
    action: string,
    change: { before?: unknown; after?: unknown; meta?: unknown },
  ): Promise<void> {
    return this.audit.record(
      { tenantId: user.tenantId, actor: { id: user.userId }, module: 'media', entityType: ENTITY, entityId, action, ...change },
      tx,
    );
  }

  private async toDto(tenantId: string, rule: MediaRule): Promise<RuleDto> {
    return (await this.toDtos(tenantId, [rule]))[0];
  }

  private async toDtos(tenantId: string, rules: MediaRule[]): Promise<RuleDto[]> {
    if (rules.length === 0) return [];
    const inputs = rules.map(fromRuleShape);
    const ids = (pick: (r: RuleInput) => (string | null | undefined)[] | null | undefined) => ({
      in: [...new Set(inputs.flatMap((r) => pick(r) ?? []).filter((x): x is string => !!x))],
    });
    const own = { tenantId, ruleId: { in: rules.map((r) => r.id) } };
    const since = new Date(Date.now() - 30 * DAY_MS);
    const [types, ministries, people, team, all, recent] = await Promise.all([
      this.prisma.mediaPieceType.findMany({
        where: { tenantId, id: ids((r) => r.pieceTypeIds) },
        select: { id: true, name: true, active: true },
      }),
      this.prisma.ministry.findMany({ where: { tenantId, id: ids((r) => r.ministryIds) }, select: { id: true, name: true } }),
      this.prisma.adminUser.findMany({
        where: { tenantId, id: ids((r) => [r.assignUserId]) },
        select: { id: true, name: true, email: true },
      }),
      this.team.list(tenantId),
      this.prisma.mediaRuleRun.groupBy({ by: ['ruleId'], where: own, _max: { createdAt: true } }),
      this.prisma.mediaRuleRun.groupBy({
        by: ['ruleId'],
        where: { ...own, createdAt: { gte: since } },
        _count: { _all: true },
      }),
    ]);
    return rules.map((rule, n) => {
      const r = inputs[n];
      const person = people.find((p) => p.id === r.assignUserId);
      return {
        id: rule.id,
        name: rule.name,
        trigger: rule.trigger,
        toStatus: r.toStatus ?? null,
        staleStatus: r.staleStatus ?? null,
        days: r.days ?? null,
        daysBefore: r.daysBefore ?? null,
        // O apagado continua no filtro: sumir da resposta faria a próxima edição ampliar a regra.
        pieceTypes: (r.pieceTypeIds ?? []).map((id) => types.find((t) => t.id === id) ?? { id, name: 'Tipo removido', active: false }),
        channels: r.channels ?? [],
        ministries: (r.ministryIds ?? []).map((id) => ministries.find((m) => m.id === id) ?? { id, name: 'Ministério removido' }),
        urgentOnly: r.urgentOnly ?? false,
        action: rule.action,
        assignUser: r.assignUserId
          ? {
              id: r.assignUserId,
              name: person?.name?.trim() || person?.email || 'Pessoa removida',
              inTeam: team.some((m) => m.id === r.assignUserId),
            }
          : null,
        overwrite: r.overwrite ?? false,
        checklistItems: r.checklistItems ?? [],
        notifyTo: r.notifyTo ?? [],
        notifyEmails: r.notifyEmails ?? [],
        message: r.message ?? null,
        active: rule.active,
        disabledReason: rule.disabledReason,
        sortOrder: rule.sortOrder,
        lastRunAt: all.find((x) => x.ruleId === rule.id)?._max.createdAt ?? null,
        runsLast30Days: recent.find((x) => x.ruleId === rule.id)?._count._all ?? 0,
        createdAt: rule.createdAt,
      };
    });
  }
}

/** Gatilhos que a rotina de tempo confere. */
export const TIME_TRIGGERS: MediaRuleTrigger[] = ['TASK_STALE', 'PUBLISH_DATE'];
