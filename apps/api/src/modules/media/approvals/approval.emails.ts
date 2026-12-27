import { escapeHtml } from '../../mail/html';
import type { EmailMessage } from '../../mail/mailer';
import { layout, P, QUOTE } from '../tasks/task-emails';

export type Piece = { to: string; churchName: string; taskNumber: number; taskTitle: string; version: number };

const DATE = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** `dd/MM às HH:mm`, no horário de Brasília. */
function when(date: Date): string {
  const part = Object.fromEntries(DATE.formatToParts(date).map((p) => [p.type, p.value]));
  return `${part.day}/${part.month} às ${part.hour}:${part.minute}`;
}

type Message = { subject: string; url: string; button: string; paragraphs: string[]; quotes?: string[] };

/** Parágrafos em texto puro: quem escapa para o HTML é só este ponto. */
function build(piece: Piece, { subject, url, button, paragraphs, quotes = [] }: Message): EmailMessage {
  const line = `Demanda ${piece.taskNumber} · ${piece.taskTitle} · versão ${piece.version}`;
  const html = (text: string) => escapeHtml(text).replace(/\r?\n/g, '<br />');
  return layout({
    to: piece.to,
    subject,
    churchName: piece.churchName,
    url,
    button,
    html: [
      `<p style="${P}"><strong>${html(line)}</strong></p>`,
      ...paragraphs.map((p) => `<p style="${P}">${html(p)}</p>`),
      ...quotes.map((q) => `<p style="${QUOTE}">${html(q)}</p>`),
    ]
      .map((block) => `\n    ${block}`)
      .join(''),
    text: [line, '', ...paragraphs, ...(quotes.length ? ['', ...quotes.map((q) => `- ${q}`)] : []), '', `${button}:`],
  });
}

const versionOf = (i: Piece) => `${i.taskTitle} (versão ${i.version})`;

export function buildExternalStepEmail(i: Piece & { approverName: string; url: string; dueAt: Date }): EmailMessage {
  return build(i, {
    subject: `Para aprovar: ${versionOf(i)}`,
    url: i.url,
    button: 'Ver e responder',
    paragraphs: [
      `Olá, ${i.approverName}! A equipe de mídia preparou esta peça e precisa da sua resposta até ${when(i.dueAt)}.`,
      'Você pode aprovar, aprovar com ajuste ou pedir ajustes. Não precisa de senha. O link é só seu: não encaminhe.',
    ],
  });
}

export function buildPanelStepEmail(i: Piece & { url: string; dueAt: Date }): EmailMessage {
  return build(i, {
    subject: `Para você aprovar: ${versionOf(i)}`,
    url: i.url,
    button: 'Abrir a versão',
    paragraphs: [`Esta versão aguarda a sua aprovação até ${when(i.dueAt)}.`],
  });
}

export function buildApprovedEmail(i: Piece & { withNotes: boolean; url: string }): EmailMessage {
  return build(i, {
    subject: `Aprovada: ${versionOf(i)}`,
    url: i.url,
    button: 'Abrir a versão',
    paragraphs: [
      i.withNotes
        ? 'A versão foi aprovada com ajustes. Eles estão no checklist da demanda; não é preciso enviar de novo.'
        : 'A versão foi aprovada e já está no acervo.',
    ],
  });
}

export function buildChangesRequestedEmail(
  i: Piece & { approverName: string; note: string | null; comments: string[]; url: string },
): EmailMessage {
  return build(i, {
    subject: `Ajustes pedidos: ${versionOf(i)}`,
    url: i.url,
    button: 'Ver os ajustes',
    paragraphs: [`${i.approverName} pediu ajustes. Envie uma nova versão quando estiver pronta.`],
    quotes: [...(i.note ? [i.note] : []), ...i.comments],
  });
}

export function buildReminderEmail(i: Piece & { url: string; dueAt: Date }): EmailMessage {
  return build(i, {
    subject: `Lembrete: ${i.taskTitle} aguarda a sua aprovação`,
    url: i.url,
    button: 'Ver e responder',
    paragraphs: [`O prazo para responder era ${when(i.dueAt)}. A peça só segue depois da sua resposta.`],
  });
}

export function buildStalledEmail(i: Piece & { approverName: string; dueAt: Date; url: string }): EmailMessage {
  return build(i, {
    subject: `Aprovação parada: ${versionOf(i)}`,
    url: i.url,
    button: 'Abrir a versão',
    paragraphs: [`${i.approverName} não respondeu até ${when(i.dueAt)}. Vale falar com quem aprova ou reenviar o link.`],
  });
}

export function buildRoundsAlertEmail(i: Piece & { round: number; url: string }): EmailMessage {
  return build(i, {
    subject: `Muitas rodadas: ${i.taskTitle} está na rodada ${i.round}`,
    url: i.url,
    button: 'Abrir a versão',
    paragraphs: [`A demanda já foi para aprovação ${i.round} vezes. Talvez valha conversar com quem pediu antes de seguir.`],
  });
}
