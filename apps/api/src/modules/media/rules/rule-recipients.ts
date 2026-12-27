import type { MediaTeamMember } from '../settings/media-team.service';
import type { NotifyParams, NotifyTarget } from './rule-shape';

export const MAX_RECIPIENTS = 30;

export type RecipientSources = { assigneeEmail: string | null; coordination: string[]; team: string[] };

export const addressKey = (email: string) => email.trim().toLowerCase();

/** Endereços da equipe para o aviso, sem repetir. Quem pediu recebe outro e-mail e não entra aqui. */
export function recipientsFor(to: NotifyTarget[], extra: string[], ctx: RecipientSources): string[] {
  const all = [
    ...(to.includes('ASSIGNEE') && ctx.assigneeEmail ? [ctx.assigneeEmail] : []),
    ...(to.includes('COORDINATION') ? ctx.coordination : []),
    ...extra,
    ...(to.includes('TEAM') ? ctx.team : []),
  ];
  return all.filter((e, i) => all.findIndex((o) => addressKey(o) === addressKey(e)) === i).slice(0, MAX_RECIPIENTS);
}

/** O mesmo, para uma demanda: o responsável só recebe enquanto estiver na equipe. */
export function recipientsOfTask(
  params: NotifyParams,
  task: { assigneeId: string | null },
  church: { team: MediaTeamMember[]; coordination: string[] },
): string[] {
  return recipientsFor(params.to, params.emails ?? [], {
    assigneeEmail: church.team.find((m) => m.id === task.assigneeId)?.email ?? null,
    coordination: church.coordination,
    team: church.team.map((m) => m.email),
  });
}
