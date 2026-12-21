import { escapeHtml } from '../../mail/html';
import type { EmailMessage } from '../../mail/mailer';

/**
 * Avisos por e-mail dos pedidos de mídia (seção 4, "Avisos por e-mail"). Funções puras, uma por
 * linha da tabela, no molde de `access/invitation.email.ts`: recebem os dados e devolvem a
 * mensagem pronta (HTML e texto). Todo valor que vem de fora passa por `escapeHtml`.
 */

type Base = { to: string; churchName: string; number: number };

/** `2026-12-24` → `24/12/2026`. */
function formatDay(ymd: string): string {
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
}

/** Texto livre (mensagem, motivo) em HTML: escapado e com as quebras de linha mantidas. */
const multiline = (value: string) => escapeHtml(value).replace(/\r?\n/g, '<br />');

const P = 'font-size: 15px; line-height: 1.6; margin: 0 0 16px;';
const NOTE = 'font-size: 13px; line-height: 1.6; color: #6b7280; margin: 0;';
const QUOTE =
  'font-size: 15px; line-height: 1.6; margin: 0 0 16px; padding: 12px 16px; background: #f3f4f6; border-radius: 8px;';

/** Moldura comum: título, parágrafos (já em HTML seguro) e, se houver, o botão com o link. */
function layout(heading: string, blocks: string[], link?: { label: string; url: string }): string {
  const urlHtml = link ? escapeHtml(link.url) : '';
  const button = link
    ? `
    <p style="text-align: center; margin: 8px 0 24px;">
      <a href="${urlHtml}" style="display: inline-block; background: #4f46e5; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-size: 15px; font-weight: 600;">
        ${escapeHtml(link.label)}
      </a>
    </p>
    <p style="${NOTE}">
      Caso o botão não funcione, copie e cole este endereço no navegador:<br />
      <a href="${urlHtml}" style="color: #4f46e5; word-break: break-all;">${urlHtml}</a>
    </p>`
    : '';
  return `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; color: #111827;">
    <h1 style="font-size: 20px; margin: 0 0 16px;">${escapeHtml(heading)}</h1>
    ${blocks.join('\n    ')}${button}
  </div>`.trim();
}

const para = (html: string, style = P) => `<p style="${style}">${html}</p>`;

const greeting = (name: string) => (name.trim() ? `Olá, ${name.trim()}` : 'Olá');

// ---------- para o solicitante ----------

/** Pedido recebido → solicitante, com o link de acompanhamento. */
export function buildRequestReceivedEmail(
  input: Base & { requesterName: string; title: string; trackingUrl: string },
): EmailMessage {
  const subject = `Recebemos o seu pedido ${input.number} — ${input.churchName}`;
  const html = layout(
    `Pedido ${input.number} recebido`,
    [
      para(`${escapeHtml(greeting(input.requesterName))},`),
      para(
        `A equipe de mídia de <strong>${escapeHtml(input.churchName)}</strong> recebeu o seu pedido ` +
          `<strong>${escapeHtml(input.title)}</strong>. Pelo link abaixo você acompanha o andamento ` +
          'e conversa com a equipe.',
      ),
    ],
    { label: 'Acompanhar o pedido', url: input.trackingUrl },
  );
  const text = [
    `${greeting(input.requesterName)},`,
    '',
    `A equipe de mídia de ${input.churchName} recebeu o seu pedido ${input.number}: ${input.title}.`,
    'Acompanhe o andamento e converse com a equipe por este link:',
    input.trackingUrl,
  ].join('\n');
  return { to: input.to, subject, html, text };
}

/** Coordenação pediu informação → solicitante, com a pergunta e o link. */
export function buildInfoRequestedEmail(
  input: Base & { requesterName: string; title: string; message: string; trackingUrl: string },
): EmailMessage {
  const subject = `Precisamos de uma informação sobre o pedido ${input.number}`;
  const html = layout(
    `Pedido ${input.number}: falta uma informação`,
    [
      para(`${escapeHtml(greeting(input.requesterName))},`),
      para(
        `A equipe de mídia de <strong>${escapeHtml(input.churchName)}</strong> precisa de uma informação ` +
          `para seguir com o pedido <strong>${escapeHtml(input.title)}</strong>:`,
      ),
      para(multiline(input.message), QUOTE),
      para('Responda pelo link abaixo.'),
    ],
    { label: 'Responder', url: input.trackingUrl },
  );
  const text = [
    `${greeting(input.requesterName)},`,
    '',
    `A equipe de mídia de ${input.churchName} precisa de uma informação para seguir com o pedido ${input.number} (${input.title}):`,
    '',
    input.message,
    '',
    'Responda por este link:',
    input.trackingUrl,
  ].join('\n');
  return { to: input.to, subject, html, text };
}

/** Pedido aceito → solicitante, com as peças e os prazos. */
export function buildRequestAcceptedEmail(
  input: Base & {
    requesterName: string;
    title: string;
    tasks: { title: string; dueDate: string | null }[];
    trackingUrl: string;
  },
): EmailMessage {
  const subject = `Pedido ${input.number} aceito`;
  const line = (t: { title: string; dueDate: string | null }) =>
    t.dueDate ? `${t.title} — até ${formatDay(t.dueDate)}` : t.title;
  const items = input.tasks.map((t) => `<li style="margin: 0 0 4px;">${escapeHtml(line(t))}</li>`).join('');
  const html = layout(
    `Pedido ${input.number} aceito`,
    [
      para(`${escapeHtml(greeting(input.requesterName))},`),
      para(
        `A equipe de mídia de <strong>${escapeHtml(input.churchName)}</strong> aceitou o pedido ` +
          `<strong>${escapeHtml(input.title)}</strong>. Estas são as peças e os prazos:`,
      ),
      `<ul style="${P} padding-left: 20px;">${items}</ul>`,
    ],
    { label: 'Acompanhar o pedido', url: input.trackingUrl },
  );
  const text = [
    `${greeting(input.requesterName)},`,
    '',
    `A equipe de mídia de ${input.churchName} aceitou o pedido ${input.number} (${input.title}). Peças e prazos:`,
    ...input.tasks.map((t) => `- ${line(t)}`),
    '',
    'Acompanhe por este link:',
    input.trackingUrl,
  ].join('\n');
  return { to: input.to, subject, html, text };
}

/** Pedido recusado → solicitante, com o motivo. */
export function buildRequestRejectedEmail(
  input: Base & { requesterName: string; title: string; reason: string; trackingUrl: string },
): EmailMessage {
  const subject = `Pedido ${input.number} não pôde ser atendido`;
  const html = layout(
    `Pedido ${input.number} não pôde ser atendido`,
    [
      para(`${escapeHtml(greeting(input.requesterName))},`),
      para(
        `A equipe de mídia de <strong>${escapeHtml(input.churchName)}</strong> não vai conseguir atender ` +
          `o pedido <strong>${escapeHtml(input.title)}</strong>. O motivo:`,
      ),
      para(multiline(input.reason), QUOTE),
    ],
    { label: 'Ver o pedido', url: input.trackingUrl },
  );
  const text = [
    `${greeting(input.requesterName)},`,
    '',
    `A equipe de mídia de ${input.churchName} não vai conseguir atender o pedido ${input.number} (${input.title}). O motivo:`,
    '',
    input.reason,
    '',
    'Veja o pedido por este link:',
    input.trackingUrl,
  ].join('\n');
  return { to: input.to, subject, html, text };
}

// ---------- para a coordenação (`notifyEmails`) ----------

type TeamBase = Base & { title: string; requesterName: string; panelUrl: string };

/** Pedido recebido → coordenação, com o selo de urgente. */
export function buildNewRequestEmail(input: TeamBase & { urgent: boolean }): EmailMessage {
  const subject = `Pedido novo ${input.number}: ${input.title}${input.urgent ? ' (urgente)' : ''}`;
  const html = layout(
    `Pedido novo ${input.number}`,
    [
      para(
        `<strong>${escapeHtml(input.requesterName)}</strong> pediu <strong>${escapeHtml(input.title)}</strong> ` +
          `à equipe de mídia de ${escapeHtml(input.churchName)}.`,
      ),
      ...(input.urgent ? [para('<strong>Urgente:</strong> alguma peça está fora do prazo mínimo.')] : []),
    ],
    { label: 'Abrir no painel', url: input.panelUrl },
  );
  const text = [
    `${input.requesterName} pediu "${input.title}" à equipe de mídia de ${input.churchName} (pedido ${input.number}).`,
    ...(input.urgent ? ['Urgente: alguma peça está fora do prazo mínimo.'] : []),
    '',
    'Abra no painel:',
    input.panelUrl,
  ].join('\n');
  return { to: input.to, subject, html, text };
}

/** Solicitante respondeu → coordenação, com a resposta. */
export function buildRequesterRepliedEmail(input: TeamBase & { body: string }): EmailMessage {
  const subject = `O solicitante respondeu o pedido ${input.number}`;
  const html = layout(
    `Resposta no pedido ${input.number}`,
    [
      para(
        `<strong>${escapeHtml(input.requesterName)}</strong> respondeu o pedido ` +
          `<strong>${escapeHtml(input.title)}</strong>:`,
      ),
      para(multiline(input.body), QUOTE),
    ],
    { label: 'Abrir no painel', url: input.panelUrl },
  );
  const text = [
    `${input.requesterName} respondeu o pedido ${input.number} (${input.title}):`,
    '',
    input.body,
    '',
    'Abra no painel:',
    input.panelUrl,
  ].join('\n');
  return { to: input.to, subject, html, text };
}

/** Solicitante cancelou → coordenação. */
export function buildRequesterCanceledEmail(input: TeamBase): EmailMessage {
  const subject = `Pedido ${input.number} cancelado pelo solicitante`;
  const html = layout(
    `Pedido ${input.number} cancelado`,
    [
      para(
        `<strong>${escapeHtml(input.requesterName)}</strong> cancelou o pedido ` +
          `<strong>${escapeHtml(input.title)}</strong>.`,
      ),
    ],
    { label: 'Abrir no painel', url: input.panelUrl },
  );
  const text = [
    `${input.requesterName} cancelou o pedido ${input.number} (${input.title}).`,
    '',
    'Abra no painel:',
    input.panelUrl,
  ].join('\n');
  return { to: input.to, subject, html, text };
}
