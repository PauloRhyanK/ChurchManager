import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { type MediaRule, type MediaTask, Prisma } from '@prisma/client';
import { CryptoService } from '../../../common/crypto.service';
import { maskEmail } from '../../../common/mask-email';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { fmtDay } from '../../ledger/core/ledger-dates';
import { type EmailMessage, Mailer } from '../../mail/mailer';
import { brDay } from '../insights/br-time';
import { MediaLinksService } from '../requests/request-links';
import { MediaTeamService } from '../settings/media-team.service';
import { MediaWorkflowSettingsService } from '../settings/media-workflow-settings.service';
import { MediaTaskHistoryService } from '../tasks/media-task-history.service';
import { MAX_ITEMS } from '../tasks/task-checklist.service';
import { inNotifyWindow } from '../tasks/task-due-state';
import { TaskNotificationsService } from '../tasks/task-notifications.service';
import { lockTask } from '../tasks/task-write';
import { MediaJobRegistry } from '../worker/media-job.registry';
import { MediaRoutineRegistry } from '../worker/media-routine.registry';
import { type EventTrigger, RULE_JOB, type TaskEventInput, TIME_TRIGGERS, triggerOf } from './media-rules.service';
import { type CandidateTask, loadCandidates } from './rule-candidates';
import { type DigestItem, digestMail, disabledMail, noticeMail, requesterMail } from './rule-mail';
import { eventKey, matchesConditions, timeKey } from './rule-matching';
import { addressKey, MAX_RECIPIENTS, recipientsOfTask } from './rule-recipients';
import type { AssignParams, ChecklistParams, NotifyParams, RuleConditions, TriggerParams } from './rule-shape';

/** Enquanto o job tem menos que isto, acontecimento ausente pode ser transação ainda aberta. */
export const RULE_EVENT_WAIT_MS = 60_000;
export const MAX_FAILS = 5;
/** Tentativas de um aviso por tempo que não chegou a ninguém. */
const MAX_TRIES = 3;
export const RULE_MAIL_GAP_MS = 600;
export const RUNS_KEEP_DAYS = 180;

/** Uma regra pode mandar 30 e-mails em série: o limite padrão da fila é curto. */
const JOB_TIMEOUT_MS = 10 * 60_000;
const DAY_MS = 86_400_000;

/** A execução nasce assim; se o processo cair no meio, é o que fica. Não conta como falha da regra. */
const UNFINISHED = 'Interrompida antes de terminar.';
const NO_PERSON = 'A pessoa da regra saiu da equipe.';
const NO_TYPES = 'Os tipos de peça da regra foram desativados.';
const TOO_MANY_FAILS = `Falhou ${MAX_FAILS} vezes seguidas.`;

type Outcome = { outcome: 'APPLIED' | 'SKIPPED' | 'FAILED'; detail?: string; disable?: string };
type RuleJob = { tenantId: string; payload: unknown; createdAt: Date };
type TaskRef = Pick<MediaTask, 'id' | 'tenantId'>;

const applied = (detail?: string): Outcome => ({ outcome: 'APPLIED', detail });
const skipped = (detail: string): Outcome => ({ outcome: 'SKIPPED', detail });
const isDuplicate = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/**
 * Aplica as regras automáticas, sempre no worker e fora da ação da pessoa. Uma regra só atribui,
 * acrescenta checklist ou avisa: nada aqui move, publica ou cancela demanda.
 */
@Injectable()
export class MediaRuleRunnerService implements OnModuleInit {
  private readonly logger = new Logger(MediaRuleRunnerService.name);
  /** Pausa entre envios: o provedor limita os e-mails por segundo. */
  mailGapMs = RULE_MAIL_GAP_MS;
  private nextMailAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly team: MediaTeamService,
    private readonly workflow: MediaWorkflowSettingsService,
    private readonly history: MediaTaskHistoryService,
    private readonly notifications: TaskNotificationsService,
    private readonly mailer: Mailer,
    private readonly links: MediaLinksService,
    private readonly crypto: CryptoService,
    private readonly jobs: MediaJobRegistry,
    private readonly routines: MediaRoutineRegistry,
  ) {}

  onModuleInit(): void {
    this.jobs.register(RULE_JOB, (job) => this.runForEvent(job), { timeoutMs: JOB_TIMEOUT_MS });
    this.routines.register('media-rules-time', 30, () => this.runTimeRules());
    this.routines.register('media-rule-runs-cleanup', 1440, () => this.cleanupRuns());
  }

  // ---------- acontecimento ----------

  async runForEvent(job: RuleJob): Promise<void> {
    const { tenantId } = job;
    const eventId = (job.payload as { eventId?: string } | null)?.eventId;
    if (!eventId) return;
    const event = await this.prisma.mediaTaskEvent.findFirst({ where: { id: eventId, tenantId } });
    if (!event) {
      if (Date.now() - job.createdAt.getTime() < RULE_EVENT_WAIT_MS) throw new Error(`Acontecimento ${eventId} ainda não gravado`);
      return; // a transação de quem mexeu foi desfeita
    }
    const found = triggerOf({ ...event, meta: event.meta as TaskEventInput['meta'] });
    if (!found) return;
    const rules = await this.prisma.mediaRule.findMany({
      where: { tenantId, active: true, trigger: found.trigger },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    for (const rule of rules) {
      if (found.trigger === 'TASK_MOVED' && (rule.triggerParams as TriggerParams).toStatus !== found.toStatus) continue;
      try {
        await this.runRule(rule, event.id, { id: event.taskId, tenantId }, found);
      } catch (error) {
        this.logger.error(`Regra ${rule.id} não concluída no acontecimento ${event.id} (tenant ${tenantId}): ${error}`);
      }
    }
  }

  private async runRule(rule: MediaRule, eventId: string, ref: TaskRef, trigger: EventTrigger): Promise<void> {
    const task = await this.prisma.mediaTask.findFirst({ where: ref });
    if (!task) return;
    const grounded = await this.hasActiveType(rule);
    if (grounded && !matchesConditions(rule.conditions as RuleConditions, task)) return;
    const runId = await this.claim(rule, task.id, eventKey(eventId));
    if (!runId) return;
    let result: Outcome;
    try {
      result = grounded ? await this.apply(rule, ref, trigger) : { outcome: 'FAILED', detail: NO_TYPES, disable: NO_TYPES };
    } catch (error) {
      this.logger.error(`Regra ${rule.id} falhou na demanda ${task.id} (tenant ${rule.tenantId}): ${error}`);
      result = { outcome: 'FAILED', detail: 'Erro ao aplicar a regra.' };
    }
    await this.finish(runId, result);
    if (result.disable) await this.disableRule(rule, result.disable);
    else if (result.outcome === 'FAILED') await this.disableIfFailing(rule);
  }

  private apply(rule: MediaRule, ref: TaskRef, trigger: EventTrigger): Promise<Outcome> {
    switch (rule.action) {
      case 'ASSIGN':
        return this.assign(rule, ref, trigger);
      case 'ADD_CHECKLIST':
        return this.addChecklist(rule, ref, trigger);
      case 'NOTIFY':
        return this.notify(rule, ref, trigger);
    }
  }

  /** Por que a regra não serve mais para a demanda como ela está agora; `null` se serve. */
  private goneReason(task: MediaTask | null, trigger: EventTrigger): string | null {
    if (!task) return 'A demanda foi apagada.';
    if (task.status === 'CANCELED') return 'A demanda foi cancelada.';
    if (trigger.trigger === 'TASK_MOVED' && task.status !== trigger.toStatus) return 'A demanda já saiu da coluna.';
    return null;
  }

  private async assign(rule: MediaRule, ref: TaskRef, trigger: EventTrigger): Promise<Outcome> {
    const { userId, overwrite } = rule.actionParams as AssignParams;
    if (!(await this.team.has(rule.tenantId, userId))) return { outcome: 'FAILED', detail: NO_PERSON, disable: NO_PERSON };
    const result = await this.prisma.$transaction(async (tx) => {
      await lockTask(tx, ref.id);
      const task = await tx.mediaTask.findFirst({ where: ref });
      const gone = this.goneReason(task, trigger);
      if (gone || !task) return skipped(gone ?? '');
      if (task.assigneeId === userId) return skipped('A demanda já é desta pessoa.');
      if (task.assigneeId && !overwrite) return skipped('A demanda já tinha responsável.');
      await tx.mediaTask.update({ where: { id: task.id }, data: { assigneeId: userId } });
      await this.record(tx, rule, ref, 'ASSIGNED', { from: task.assigneeId, to: userId });
      return applied();
    });
    if (result.outcome === 'APPLIED') await this.notifications.assigned(rule.tenantId, ref.id);
    return result;
  }

  private async addChecklist(rule: MediaRule, ref: TaskRef, trigger: EventTrigger): Promise<Outcome> {
    const { items } = rule.actionParams as ChecklistParams;
    return this.prisma.$transaction(async (tx) => {
      await lockTask(tx, ref.id);
      const gone = this.goneReason(await tx.mediaTask.findFirst({ where: ref }), trigger);
      if (gone) return skipped(gone);
      const where = { tenantId: ref.tenantId, taskId: ref.id };
      const current = await tx.mediaTaskChecklistItem.findMany({ where, select: { text: true, sortOrder: true } });
      const have = new Set(current.map((i) => i.text.trim()));
      const fresh = [...new Set(items.map((i) => i.trim()))].filter((i) => !have.has(i));
      if (fresh.length === 0) return skipped('Os itens já estavam no checklist.');
      const texts = fresh.slice(0, Math.max(0, MAX_ITEMS - current.length));
      if (texts.length === 0) return skipped(`O checklist já está no limite de ${MAX_ITEMS} itens.`);
      const last = current.reduce((max, i) => Math.max(max, i.sortOrder), -1);
      await tx.mediaTaskChecklistItem.createMany({
        data: texts.map((text, n) => ({ ...where, text, sortOrder: last + 1 + n })),
      });
      await this.record(tx, rule, ref, 'RULE_CHECKLIST_ADDED', { items: texts });
      return applied(texts.length < fresh.length ? `Entraram ${texts.length} de ${fresh.length}: o checklist encheu.` : undefined);
    });
  }

  private async notify(rule: MediaRule, ref: TaskRef, trigger: EventTrigger): Promise<Outcome> {
    const task = await this.prisma.mediaTask.findFirst({ where: ref });
    const gone = this.goneReason(task, trigger);
    if (gone || !task) return skipped(gone ?? '');
    const params = rule.actionParams as NotifyParams;
    const [team, { notifyEmails }, church] = await Promise.all([
      this.team.list(rule.tenantId),
      this.workflow.get(rule.tenantId),
      this.church(rule.tenantId),
    ]);
    const requester = params.to.includes('REQUESTER') ? await this.requesterNotice(task, church) : null;
    const mails = recipientsOfTask(params, task, { team, coordination: notifyEmails })
      .slice(0, MAX_RECIPIENTS - (requester ? 1 : 0))
      .map((to) =>
        noticeMail({
          to,
          churchName: church.name,
          ruleName: rule.name,
          message: params.message,
          url: this.links.panelTaskUrl(task.id),
          task: { number: task.number, title: task.title, status: task.status, dueDate: fmtDay(task.dueDate) },
        }),
      );
    if (requester) mails.push(requester);
    if (mails.length === 0) return skipped('Não havia ninguém para avisar.');
    let sent = 0;
    for (const mail of mails) if (await this.send(mail)) sent += 1;
    return this.noticeOutcome(rule, ref, sent, mails.length);
  }

  /** E-mail à parte para quem pediu; demanda sem pedido ou pedido sem e-mail não tem. */
  private async requesterNotice(task: MediaTask, church: { name: string; slug: string }): Promise<EmailMessage | null> {
    if (!task.requestId) return null;
    const request = await this.prisma.mediaRequest.findFirst({
      where: { id: task.requestId, tenantId: task.tenantId },
      select: { requesterEmail: true, trackingTokenEnc: true },
    });
    if (!request?.requesterEmail) return null;
    return requesterMail({
      to: request.requesterEmail,
      churchName: church.name,
      title: task.title,
      published: task.status === 'PUBLISHED',
      publishedUrl: task.status === 'PUBLISHED' ? task.publishedUrl : null,
      url: this.links.trackingUrl(church.slug, this.crypto.decrypt(request.trackingTokenEnc)),
    });
  }

  // ---------- tempo ----------

  /** Rotina de 30 min: demandas paradas e datas de publicação, só das 8h às 20h, agrupadas por pessoa. */
  async runTimeRules(now: Date = new Date()): Promise<void> {
    if (!inNotifyWindow(now)) return;
    const rules = await this.prisma.mediaRule.findMany({
      where: { active: true, trigger: { in: TIME_TRIGGERS } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    for (const tenantId of new Set(rules.map((r) => r.tenantId))) {
      try {
        await this.runTenantTimeRules(tenantId, rules.filter((r) => r.tenantId === tenantId), now);
      } catch (error) {
        this.logger.error(`Regras por tempo não concluídas (tenant ${tenantId}): ${error}`);
      }
    }
  }

  private async runTenantTimeRules(tenantId: string, all: MediaRule[], now: Date): Promise<void> {
    const [team, { notifyEmails }, church] = await Promise.all([
      this.team.list(tenantId),
      this.workflow.get(tenantId),
      this.church(tenantId),
    ]);
    const rules: MediaRule[] = [];
    for (const rule of all) {
      if (await this.hasActiveType(rule)) rules.push(rule);
      else await this.disableRule(rule, NO_TYPES);
    }
    if (rules.length === 0) return;
    const statuses = [...new Set(rules.map((r) => (r.triggerParams as TriggerParams).status ?? ('APPROVED' as const)))];
    const tasks = await loadCandidates(this.prisma, tenantId, statuses);
    const at = { instant: now, today: brDay(now) };

    const due: { rule: MediaRule; task: CandidateTask; key: string; to: string[] }[] = [];
    for (const rule of rules) {
      const matcher = { trigger: rule.trigger, params: rule.triggerParams as TriggerParams };
      for (const task of tasks) {
        const key = matchesConditions(rule.conditions as RuleConditions, task) ? timeKey(matcher, task, at) : null;
        if (!key) continue;
        const to = recipientsOfTask(rule.actionParams as NotifyParams, task, { team, coordination: notifyEmails });
        if (to.length > 0) due.push({ rule, task, key, to }); // sem ninguém, a próxima rodada tenta de novo
      }
    }
    if (due.length === 0) return;
    const done = await this.prisma.mediaRuleRun.findMany({
      where: { ruleId: { in: rules.map((r) => r.id) }, dedupeKey: { in: [...new Set(due.map((d) => d.key))] } },
      select: { ruleId: true, dedupeKey: true },
    });
    const seen = new Set(done.map((r) => `${r.ruleId}|${r.dedupeKey}`));

    const runs: { id: string; rule: MediaRule; task: CandidateTask; key: string; total: number; sent: number }[] = [];
    const inbox = new Map<string, { to: string; items: DigestItem[]; runs: typeof runs }>();
    for (const { rule, task, key, to } of due) {
      if (seen.has(`${rule.id}|${key}`)) continue;
      const id = await this.claim(rule, task.id, key, now);
      if (!id) continue;
      const run = { id, rule, task, key, total: to.length, sent: 0 };
      runs.push(run);
      for (const email of to) {
        const box = inbox.get(addressKey(email)) ?? { to: email, items: [], runs: [] };
        box.items.push({
          ruleName: rule.name,
          message: (rule.actionParams as NotifyParams).message,
          number: task.number,
          title: task.title,
          url: this.links.panelTaskUrl(task.id),
        });
        box.runs.push(run);
        inbox.set(addressKey(email), box);
      }
    }
    for (const box of inbox.values()) {
      const url = box.items.length === 1 ? box.items[0].url : this.links.panelTasksUrl();
      if (!(await this.send(digestMail({ to: box.to, churchName: church.name, items: box.items, url })))) continue;
      for (const run of box.runs) run.sent += 1;
    }
    for (const run of runs) {
      await this.finish(run.id, await this.noticeOutcome(run.rule, { id: run.task.id, tenantId }, run.sent, run.total));
      if (run.sent === 0) await this.releaseForRetry(run.id, run.rule.id, run.key);
    }
    for (const rule of rules) if (runs.some((r) => r.rule === rule && r.sent === 0)) await this.disableIfFailing(rule);
  }

  /** Execuções antigas saem: servem de histórico recente e de trava contra repetição. */
  async cleanupRuns(now: Date = new Date()): Promise<void> {
    await this.prisma.mediaRuleRun.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - RUNS_KEEP_DAYS * DAY_MS) } } });
  }

  // ---------- comum ----------

  /** Reserva a execução; a chave única por regra impede a repetição. `null`: já foi feita. */
  private async claim(rule: MediaRule, taskId: string, dedupeKey: string, createdAt = new Date()): Promise<string | null> {
    try {
      const data = { tenantId: rule.tenantId, ruleId: rule.id, taskId, dedupeKey, outcome: 'FAILED' as const, detail: UNFINISHED, createdAt };
      return (await this.prisma.mediaRuleRun.create({ data, select: { id: true } })).id;
    } catch (error) {
      if (isDuplicate(error)) return null;
      throw error;
    }
  }

  /** Ninguém recebeu: a chave volta a ficar livre para a próxima rodada, até `MAX_TRIES` tentativas. */
  private async releaseForRetry(id: string, ruleId: string, key: string): Promise<void> {
    const tries = Array.from({ length: MAX_TRIES - 1 }, (_, n) => `${key}#${n + 1}`);
    const used = await this.prisma.mediaRuleRun.count({ where: { ruleId, dedupeKey: { in: tries } } });
    if (used < tries.length) await this.prisma.mediaRuleRun.update({ where: { id }, data: { dedupeKey: tries[used] } });
  }

  private async finish(id: string, { outcome, detail }: Outcome): Promise<void> {
    await this.prisma.mediaRuleRun.update({ where: { id }, data: { outcome, detail: detail ?? null } });
  }

  /** Falhou só se nenhum envio passou. O evento é registro do que já saiu: se não gravar, o aviso continua valendo. */
  private async noticeOutcome(rule: MediaRule, ref: TaskRef, sent: number, total: number): Promise<Outcome> {
    if (sent === 0) return { outcome: 'FAILED', detail: 'Nenhum e-mail foi enviado.' };
    try {
      await this.record(this.prisma, rule, ref, 'RULE_NOTIFIED', { recipients: sent });
    } catch (error) {
      this.logger.error(`Aviso da regra ${rule.id} fora do histórico da demanda ${ref.id} (tenant ${ref.tenantId}): ${error}`);
    }
    return applied(sent < total ? `${sent} de ${total} e-mails enviados.` : undefined);
  }

  private async record(
    db: Prisma.TransactionClient,
    rule: MediaRule,
    ref: TaskRef,
    kind: string,
    meta: Record<string, unknown>,
  ): Promise<void> {
    await this.history.record(db, {
      tenantId: ref.tenantId,
      taskId: ref.id,
      kind,
      meta: { ...meta, ruleId: rule.id, ruleName: rule.name },
      actor: { id: null, name: `Regra: ${rule.name}` },
    });
  }

  /** Filtro de tipos vazio não restringe; com todos inativos ou apagados, a regra ficou sem chão. */
  private async hasActiveType(rule: MediaRule): Promise<boolean> {
    const { pieceTypeIds } = rule.conditions as RuleConditions;
    if (!pieceTypeIds?.length) return true;
    return (await this.prisma.mediaPieceType.count({ where: { tenantId: rule.tenantId, active: true, id: { in: pieceTypeIds } } })) > 0;
  }

  /** Falhas seguidas: cada acontecimento conta uma; nas regras por tempo, a rodada inteira conta uma. */
  private async disableIfFailing(rule: MediaRule): Promise<void> {
    const last = await this.prisma.mediaRuleRun.findMany({
      // Só desde a última edição: religar a regra começa a conta de novo.
      where: { ruleId: rule.id, outcome: { in: ['APPLIED', 'FAILED'] }, createdAt: { gte: rule.updatedAt } },
      orderBy: { createdAt: 'desc' },
      take: MAX_FAILS * 200,
      select: { outcome: true, detail: true, createdAt: true, dedupeKey: true },
    });
    // As execuções de uma rodada por tempo nascem com o mesmo horário.
    const byTime = TIME_TRIGGERS.includes(rule.trigger);
    const roundOf = (r: (typeof last)[number]) => (byTime ? r.createdAt.toISOString() : r.dedupeKey);
    const applied = new Set(last.filter((r) => r.outcome === 'APPLIED').map(roundOf));
    const rounds = [...new Set(last.filter((r) => r.detail !== UNFINISHED).map(roundOf))].slice(0, MAX_FAILS);
    if (rounds.length === MAX_FAILS && !rounds.some((r) => applied.has(r))) await this.disableRule(rule, TOO_MANY_FAILS);
  }

  /** Desliga, registra sem autor e avisa a coordenação, uma vez só. */
  async disableRule(rule: MediaRule, reason: string): Promise<void> {
    const { tenantId } = rule;
    const { count } = await this.prisma.mediaRule.updateMany({
      where: { id: rule.id, active: true },
      data: { active: false, disabledReason: reason },
    });
    if (count === 0) return;
    try {
      await this.audit.record({
        tenantId,
        module: 'media',
        entityType: 'MediaRule',
        entityId: rule.id,
        action: 'DISABLE',
        before: { active: true },
        after: { active: false, disabledReason: reason },
      });
      const [{ notifyEmails }, church] = await Promise.all([this.workflow.get(tenantId), this.church(tenantId)]);
      const message = { churchName: church.name, ruleName: rule.name, reason, url: this.links.panelRulesUrl() };
      for (const to of notifyEmails) await this.send(disabledMail({ ...message, to }));
    } catch (error) {
      this.logger.error(`Regra ${rule.id} desligada sem aviso (tenant ${tenantId}): ${error}`);
    }
  }

  private async church(tenantId: string): Promise<{ name: string; slug: string }> {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true, slug: true } });
    return { name: tenant?.name ?? '', slug: tenant?.slug ?? '' };
  }

  /** Um e-mail, respeitando a pausa. Falha vai para o log; devolve se saiu. */
  private async send(message: EmailMessage): Promise<boolean> {
    const wait = this.nextMailAt - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      await this.mailer.send(message);
      return true;
    } catch (error) {
      this.logger.error(`Aviso de regra não enviado para ${maskEmail(message.to)}: ${error}`);
      return false;
    } finally {
      this.nextMailAt = Date.now() + this.mailGapMs;
    }
  }
}
