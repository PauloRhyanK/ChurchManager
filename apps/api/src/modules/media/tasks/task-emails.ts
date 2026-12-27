import { escapeHtml } from '../../mail/html';
import type { EmailMessage } from '../../mail/mailer';

export type TaskEmailKind = 'ASSIGNED' | 'DUE_SOON' | 'OVERDUE' | 'COMMENT';

/** `dueDate` em `AAAA-MM-DD`. */
type TaskLine = { number: number; title: string; dueDate: string | null };

type TaskEmailInput = {
  kind: TaskEmailKind;
  to: string;
  churchName: string;
  url: string;
  task: TaskLine;
  comment?: { authorName: string; body: string };
};

const SUBJECTS: Record<TaskEmailKind, (n: number) => string> = {
  ASSIGNED: (n) => `Demanda ${n} atribuída a você`,
  DUE_SOON: (n) => `Demanda ${n} vence em breve`,
  OVERDUE: (n) => `Demanda ${n} está atrasada`,
  COMMENT: (n) => `Nova mensagem na demanda ${n}`,
};

export const P = 'font-size: 15px; line-height: 1.6; margin: 0 0 16px;';
const NOTE = 'font-size: 13px; line-height: 1.6; color: #6b7280; margin: 0;';
export const QUOTE = `${P} padding: 12px 16px; background: #f3f4f6; border-radius: 8px;`;

const dueText = (ymd: string | null) => (ymd ? `Prazo: ${ymd.split('-').reverse().join('/')}` : 'Sem prazo definido');

/** Aviso de demanda para a equipe: título, prazo, a mensagem (se for o caso) e o botão para o cartão. */
export function buildTaskEmail({ kind, to, churchName, url, task, comment }: TaskEmailInput): EmailMessage {
  const subject = SUBJECTS[kind](task.number);
  const due = dueText(task.dueDate);
  const quote = comment
    ? `
    <p style="${QUOTE}"><strong>${escapeHtml(comment.authorName)}</strong><br />${escapeHtml(comment.body).replace(/\r?\n/g, '<br />')}</p>`
    : '';
  return layout({
    to,
    subject,
    churchName,
    url,
    button: 'Abrir a demanda',
    html: `
    <p style="${P}"><strong>${escapeHtml(task.title)}</strong><br />${due}</p>${quote}`,
    text: [task.title, due, ...(comment ? ['', `${comment.authorName}:`, comment.body] : []), '', 'Abra a demanda por este link:'],
  });
}

/** Várias demandas atribuídas de uma vez (aceite do pedido) à mesma pessoa: um e-mail só, com a lista. */
export function buildAssignedTasksEmail(input: Pick<TaskEmailInput, 'to' | 'churchName' | 'url'> & { tasks: TaskLine[] }): EmailMessage {
  const { tasks, ...rest } = input;
  return layout({
    ...rest,
    subject: `${tasks.length} demandas atribuídas a você`,
    button: 'Ver minhas demandas',
    html: tasks
      .map((t) => `
    <p style="${P}"><strong>#${t.number} · ${escapeHtml(t.title)}</strong><br />${dueText(t.dueDate)}</p>`)
      .join(''),
    text: [...tasks.flatMap((t) => [`#${t.number} · ${t.title}`, dueText(t.dueDate), '']), 'Veja suas demandas por este link:'],
  });
}

type LayoutInput = { to: string; subject: string; churchName: string; url: string; button: string; html: string; text: string[] };

/** Corpo comum dos e-mails da equipe. `html` já vem escapado; assunto, endereço e igreja são escapados aqui. */
export function layout({ to, subject, churchName, url, button, html: body, text: lines }: LayoutInput): EmailMessage {
  const urlHtml = escapeHtml(url);
  const html = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; color: #111827;">
    <h1 style="font-size: 20px; margin: 0 0 16px;">${escapeHtml(subject)}</h1>${body}
    <p style="text-align: center; margin: 8px 0 24px;">
      <a href="${urlHtml}" style="display: inline-block; background: #4f46e5; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-size: 15px; font-weight: 600;">${button}</a>
    </p>
    <p style="${NOTE}">
      Caso o botão não funcione, copie e cole este endereço no navegador:<br />
      <a href="${urlHtml}" style="color: #4f46e5; word-break: break-all;">${urlHtml}</a>
    </p>
    <p style="${NOTE} margin-top: 16px;">Equipe de mídia de ${escapeHtml(churchName)}</p>
  </div>`.trim();
  const text = [
    subject,
    '',
    ...lines,
    url,
    '',
    `Equipe de mídia de ${churchName}`,
  ].join('\n');
  return { to, subject, html, text };
}
