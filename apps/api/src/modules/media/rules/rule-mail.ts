import type { MediaTaskStatus } from '@prisma/client';
import { escapeHtml } from '../../mail/html';
import type { EmailMessage } from '../../mail/mailer';
import { layout, P, QUOTE } from '../tasks/task-emails';
import { TASK_STATUS_LABELS } from '../tasks/task-transitions';

const dueText = (ymd: string | null) => (ymd ? `Prazo: ${ymd.split('-').reverse().join('/')}` : 'Sem prazo definido');
const lines = (s: string) => escapeHtml(s).replace(/\r?\n/g, '<br />');

type Base = { to: string; churchName: string };

/** Aviso de regra para a equipe: a demanda, a mensagem da regra e o botão para o cartão. `dueDate` em `AAAA-MM-DD`. */
export function noticeMail(
  input: Base & {
    ruleName: string;
    message?: string;
    url: string;
    task: { number: number; title: string; status: MediaTaskStatus; dueDate: string | null };
  },
): EmailMessage {
  const { task, message, ruleName, ...rest } = input;
  const state = `${TASK_STATUS_LABELS[task.status]} · ${dueText(task.dueDate)}`;
  return layout({
    ...rest,
    subject: `${ruleName}: demanda ${task.number}`,
    button: 'Abrir a demanda',
    html: `
    <p style="${P}"><strong>#${task.number} · ${escapeHtml(task.title)}</strong><br />${state}</p>${
      message
        ? `
    <p style="${QUOTE}">${lines(message)}</p>`
        : ''
    }`,
    text: [`#${task.number} · ${task.title}`, state, ...(message ? ['', message] : []), '', 'Abra a demanda por este link:'],
  });
}

/** Aviso para quem pediu: só o título, o acompanhamento e a publicação. A mensagem da regra é da equipe e não entra. */
export function requesterMail(
  input: Base & { title: string; published: boolean; publishedUrl: string | null; url: string },
): EmailMessage {
  const { title, published, publishedUrl, ...rest } = input;
  const link = publishedUrl && /^https?:\/\//i.test(publishedUrl) ? publishedUrl : null;
  const what = published ? 'foi publicada' : 'foi aprovada';
  return layout({
    ...rest,
    subject: published ? 'Sua peça foi publicada' : 'Sua peça foi aprovada',
    button: 'Acompanhar o pedido',
    html: `
    <p style="${P}">A peça <strong>${escapeHtml(title)}</strong> ${what}.</p>${
      link
        ? `
    <p style="${P}">Veja a publicação: <a href="${escapeHtml(link)}" style="color: #4f46e5; word-break: break-all;">${escapeHtml(link)}</a></p>`
        : ''
    }`,
    text: [`A peça "${title}" ${what}.`, ...(link ? [`Veja a publicação: ${link}`] : []), '', 'Acompanhe o pedido por este link:'],
  });
}

export type DigestItem = { ruleName: string; message?: string; number: number; title: string; url: string };

/** Avisos por tempo: um e-mail por pessoa por rodada, com as demandas de cada regra. */
export function digestMail(input: Base & { items: DigestItem[]; url: string }): EmailMessage {
  const { items, ...rest } = input;
  const byRule = [...new Set(items.map((i) => i.ruleName))].map((name) => items.filter((i) => i.ruleName === name));
  return layout({
    ...rest,
    subject: items.length === 1 ? `${items[0].ruleName}: demanda ${items[0].number}` : `${items.length} avisos das demandas`,
    button: 'Abrir as demandas',
    html: byRule
      .map(
        (group) => `
    <p style="${P}"><strong>${escapeHtml(group[0].ruleName)}</strong>${group[0].message ? `<br />${lines(group[0].message)}` : ''}${group
      .map((i) => `<br /><a href="${escapeHtml(i.url)}" style="color: #4f46e5;">#${i.number} · ${escapeHtml(i.title)}</a>`)
      .join('')}</p>`,
      )
      .join(''),
    text: [
      ...byRule.flatMap((group) => [
        group[0].ruleName,
        ...(group[0].message ? [group[0].message] : []),
        ...group.map((i) => `#${i.number} · ${i.title}: ${i.url}`),
        '',
      ]),
      'Veja as demandas por este link:',
    ],
  });
}

/** O sistema desligou a regra: a coordenação decide o que fazer. */
export function disabledMail(input: Base & { ruleName: string; reason: string; url: string }): EmailMessage {
  const { ruleName, reason, ...rest } = input;
  return layout({
    ...rest,
    subject: 'Uma regra automática foi desligada',
    button: 'Ver as regras',
    html: `
    <p style="${P}">A regra <strong>${escapeHtml(ruleName)}</strong> foi desligada pelo sistema.<br />${escapeHtml(reason)}</p>`,
    text: [`A regra "${ruleName}" foi desligada pelo sistema.`, reason, '', 'Veja as regras por este link:'],
  });
}
