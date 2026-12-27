import type { MediaApprovalDecision, MediaApprovalStepStatus, MediaApproverType } from '@prisma/client';
import type { Range } from './period';
import { type DaysSummary, daysBetween, rate, summarize, summarizeDays } from './stats';

export type StepRow = {
  stepOrder: number;
  approverType: MediaApproverType;
  status: MediaApprovalStepStatus;
  decision: MediaApprovalDecision | null;
  dueAt: Date | null;
  decidedAt: Date | null;
  decidedOnBehalf: boolean;
};
export type DeliverableRow = { sentForApprovalAt: Date | null; steps: StepRow[] };

const APPROVER_TYPES: MediaApproverType[] = ['REQUESTER', 'COORDINATION', 'USER'];

export type ApprovalsBlockBody = {
  rounds: { n: number; avg: number | null; median: number | null; one: number; two: number; threeOrMore: number };
  firstTime: { count: number; rate: number | null };
  noApproval: number;
  versionsSent: { value: number };
  responseTime: DaysSummary;
  onTime: { n: number; count: number; rate: number | null };
  decisions: { approved: number; approvedWithNotes: number; changesRequested: number };
  onBehalf: number;
  byApproverType: ({ approverType: MediaApproverType } & DaysSummary)[];
};

/** Quando a etapa passou a esperar a pessoa: a resposta anterior mais próxima; sem nenhuma, o envio da versão. */
export function stepWaitStart(d: DeliverableRow, step: StepRow): Date | null {
  const [previous] = d.steps
    .filter((s) => s.stepOrder < step.stepOrder && s.status === 'DECIDED' && s.decidedAt)
    .sort((a, b) => b.stepOrder - a.stepOrder);
  return previous?.decidedAt ?? d.sentForApprovalAt;
}

type Answer = { step: StepRow; decidedAt: Date; days: number | null };

/** Etapas respondidas dentro de `range`. */
function answersIn(deliverables: DeliverableRow[], range: Range): Answer[] {
  return deliverables.flatMap((d) =>
    d.steps.flatMap((step) => {
      const { decidedAt } = step;
      if (step.status !== 'DECIDED' || !decidedAt || decidedAt < range.gte || decidedAt >= range.lt) return [];
      const start = stepWaitStart(d, step);
      return [{ step, decidedAt, days: start && daysBetween(start, decidedAt) }];
    }),
  );
}
const responseOf = (answers: Answer[]) => summarizeDays(answers.flatMap((a) => (a.days === null ? [] : [a.days])));

export const responseTimeIn = (deliverables: DeliverableRow[], range: Range) => responseOf(answersIn(deliverables, range));
/** Demanda aprovada sem passar por ninguém (rodada 0) fica fora da média. */
export const roundsOf = (rounds: number[]) => summarize(rounds.filter((r) => r > 0));

/** Bloco Aprovação: `rounds` são as rodadas das entregues no período; os tempos vêm das etapas respondidas nele. */
export function approvalsBlock(input: {
  rounds: number[];
  versionsSent: number;
  deliverables: DeliverableRow[];
  range: Range;
}): ApprovalsBlockBody {
  const withRound = input.rounds.filter((r) => r > 0);
  const one = withRound.filter((r) => r === 1).length;
  const two = withRound.filter((r) => r === 2).length;
  const answers = answersIn(input.deliverables, input.range);
  const withDue = answers.filter((a) => a.step.dueAt);
  const inTime = withDue.filter((a) => a.decidedAt <= a.step.dueAt!).length;
  const decided = (d: MediaApprovalDecision) => answers.filter((a) => a.step.decision === d).length;
  return {
    rounds: { ...roundsOf(input.rounds), one, two, threeOrMore: withRound.length - one - two },
    firstTime: { count: one, rate: rate(one, withRound.length) },
    noApproval: input.rounds.length - withRound.length,
    versionsSent: { value: input.versionsSent },
    responseTime: responseOf(answers),
    onTime: { n: withDue.length, count: inTime, rate: rate(inTime, withDue.length) },
    decisions: {
      approved: decided('APPROVED'),
      approvedWithNotes: decided('APPROVED_WITH_NOTES'),
      changesRequested: decided('CHANGES_REQUESTED'),
    },
    onBehalf: answers.filter((a) => a.step.decidedOnBehalf).length,
    byApproverType: APPROVER_TYPES.map((approverType) => ({
      approverType,
      ...responseOf(answers.filter((a) => a.step.approverType === approverType)),
    })),
  };
}
