/**
 * Apoio dos specs das regras automáticas. Só teste: nada aqui é registrado no `MediaModule`.
 * Usa o banco em memória do quadro (`tasks/testing.ts`), com o registrador ligado nas regras de verdade.
 */
import { randomUUID } from 'node:crypto';
import type { MediaTaskStatus } from '@prisma/client';
import type { EmailMessage } from '../../mail/mailer';
import { newRow, type Row, TENANT } from '../settings/testing';
import { taskWorld } from '../tasks/testing';
import { MediaJobRegistry } from '../worker/media-job.registry';
import { MediaJobsService } from '../worker/media-jobs.service';
import { MediaRoutineRegistry } from '../worker/media-routine.registry';
import { MediaRuleRunnerService } from './media-rule-runner.service';
import { MediaRulesService } from './media-rules.service';

export type RuleWorldOptions = { mailFailsFor?: (to: string) => boolean };

/** `groupBy({ by: ['ruleId'], _max, _count })` das execuções. */
const runGroups = (rows: Row[]) => async (args: { where: Row }) => {
  const since: Date | undefined = args.where.createdAt?.gte;
  const own = rows.filter((r) => r.tenantId === args.where.tenantId && (!since || r.createdAt >= since));
  return [...new Set(own.map((r) => r.ruleId))].map((ruleId) => {
    const mine = own.filter((r) => r.ruleId === ruleId);
    return {
      ruleId,
      _count: { _all: mine.length },
      _max: { createdAt: mine.reduce((m, r) => (r.createdAt > m ? r.createdAt : m), mine[0].createdAt) },
    };
  });
};

export function ruleWorld(opts: RuleWorldOptions = {}) {
  const mails: EmailMessage[] = [];
  const w = taskWorld({
    mailer: {
      async send(message: EmailMessage) {
        if (opts.mailFailsFor?.(message.to)) throw new Error('e-mail fora do ar');
        mails.push(message);
      },
    },
  });
  Object.assign(w.db.mediaRuleRun, { groupBy: runGroups(w.rows.mediaRuleRun) });
  const jobs = new MediaJobsService(w.prisma);
  const rules = new MediaRulesService(w.prisma, w.auditService, w.team, w.workflow, jobs);
  Object.assign(w.history, { rules }); // o registrador avisa as regras de verdade
  const runner = new MediaRuleRunnerService(
    w.prisma,
    w.auditService,
    w.team,
    w.workflow,
    w.history,
    w.notify,
    w.mailer,
    w.links,
    w.crypto,
    new MediaJobRegistry(),
    new MediaRoutineRegistry(),
  );
  runner.mailGapMs = 0;

  let order = 0;
  return {
    ...w,
    mails,
    jobs,
    rules,
    runner,
    to: () => mails.map((m) => m.to),
    runs: () => w.rows.mediaRuleRun,
    /** Regra já gravada, da igreja de teste. */
    rule(over: Row): Row {
      const row = newRow('mediaRule', { tenantId: TENANT.id, name: 'Regra de teste', sortOrder: (order += 1000), ...over });
      w.rows.mediaRule.push(row);
      return row;
    },
    /** Acontecimento já gravado no histórico. */
    event(taskId: string, toStatus: MediaTaskStatus, over: Row = {}): Row & { id: string } {
      const row = { ...newRow('mediaTaskEvent', { tenantId: TENANT.id, taskId, kind: 'STATUS_CHANGED', toStatus, ...over }), id: randomUUID() as string };
      w.rows.mediaTaskEvent.push(row);
      return row;
    },
    /** O job que o worker entregaria para o acontecimento. */
    job: (event: { id: string }, over: Row = {}) => ({
      tenantId: TENANT.id,
      payload: { eventId: event.id },
      createdAt: new Date(),
      ...over,
    }),
  };
}

export type RuleWorld = ReturnType<typeof ruleWorld>;
/** Espera o que foi disparado sem `await`. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
