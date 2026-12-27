import { escapeHtml } from '../../mail/html';
import type { EmailMessage } from '../../mail/mailer';

export type TaskEmailKind = 'ASSIGNED' | 'DUE_SOON' | 'OVERDUE' | 'COMMENT';

type TaskEmailInput = {
  kind: TaskEmailKind;
  to: string;
  churchName: string;
  url: string;
  /** `dueDate` em `AAAA-MM-DD`. */
  task: { number: number; title: string; dueDate: string | null };
  comment?: { authorName: string; body: string };
};

const SUBJECTS: Record<TaskEmailKind, (n: number) => string> = {
  ASSIGNED: (n) => `Demanda ${n} atribuída a você`,
  DUE_SOON: (n) => `Demanda ${n} vence em breve`,
  OVERDUE: (n) => `Demanda ${n} está atrasada`,
  COMMENT: (n) => `Nova mensagem na demanda ${n}`,
};

const P = 'font-size: 15px; line-height: 1.6; margin: 0 0 16px;';
const NOTE = 'font-size: 13px; line-height: 1.6; color: #6b7280; margin: 0;';
const QUOTE = `${P} padding: 12px 16px; background: #f3f4f6; border-radius: 8px;`;

/** Aviso de demanda para a equipe: título, prazo, a mensagem (se for o caso) e o botão para o cartão. */
export function buildTaskEmail({ kind, to, churchName, url, task, comment }: TaskEmailInput): EmailMessage {
  const subject = SUBJECTS[kind](task.number);
  const due = task.dueDate ? `Prazo: ${task.dueDate.split('-').reverse().join('/')}` : 'Sem prazo definido';
  const urlHtml = escapeHtml(url);
  const quote = comment
    ? `
    <p style="${QUOTE}"><strong>${escapeHtml(comment.authorName)}</strong><br />${escapeHtml(comment.body).replace(/\r?\n/g, '<br />')}</p>`
    : '';
  const html = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; color: #111827;">
    <h1 style="font-size: 20px; margin: 0 0 16px;">${subject}</h1>
    <p style="${P}"><strong>${escapeHtml(task.title)}</strong><br />${due}</p>${quote}
    <p style="text-align: center; margin: 8px 0 24px;">
      <a href="${urlHtml}" style="display: inline-block; background: #4f46e5; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-size: 15px; font-weight: 600;">Abrir a demanda</a>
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
    task.title,
    due,
    ...(comment ? ['', `${comment.authorName}:`, comment.body] : []),
    '',
    'Abra a demanda por este link:',
    url,
    '',
    `Equipe de mídia de ${churchName}`,
  ].join('\n');
  return { to, subject, html, text };
}
