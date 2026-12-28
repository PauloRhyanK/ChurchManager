import { escapeHtml } from '../../../mail/html';
import type { EmailMessage } from '../../../mail/mailer';

export type PhotoNoticeKind =
  | 'OFFER'
  | 'RELEASED'
  | 'LAST_DAYS'
  | 'ENROLLMENT_REJECTED'
  | 'LAST_DAYS_TEAM'
  | 'ENROLLMENTS_PENDING'
  | 'REMOVAL_REQUEST'
  | 'PAYMENT_TO_REFUND';

export interface PhotoNoticeEmailInput {
  kind: PhotoNoticeKind;
  to: string;
  churchName: string;
  firstName?: string;
  albumTitle?: string;
  url?: string | null;
  untilLabel?: string;
  count?: number;
  reason?: string;
  amountLabel?: string;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

function content(i: PhotoNoticeEmailInput): { subject: string; heading: string; lines: string[]; button: string } {
  const album = i.albumTitle ?? '';
  switch (i.kind) {
    case 'OFFER':
      return {
        subject: `Encontramos fotos suas — ${album}`,
        heading: 'Encontramos fotos suas',
        lines: [
          `Você aparece em fotos de ${album}.`,
          `Entre no site da igreja para ver.${i.untilLabel ? ` Elas ficam disponíveis até ${i.untilLabel}.` : ''}`,
        ],
        button: 'Ver minhas fotos',
      };
    case 'RELEASED':
      return {
        subject: 'Suas fotos estão liberadas',
        heading: 'Suas fotos estão liberadas',
        lines: [`As fotos de ${album} já podem ser baixadas.`, ...(i.untilLabel ? [`Baixe até ${i.untilLabel}.`] : [])],
        button: 'Baixar minhas fotos',
      };
    case 'LAST_DAYS':
      return {
        subject: `Últimos dias para ver suas fotos — ${album}`,
        heading: 'Últimos dias para ver suas fotos',
        lines: [`As fotos de ${album} saem do ar em ${i.untilLabel}. Depois disso, elas são apagadas.`],
        button: 'Ver minhas fotos',
      };
    case 'ENROLLMENT_REJECTED':
      return {
        subject: 'Precisamos de outra foto do seu rosto',
        heading: 'Precisamos de outra foto do seu rosto',
        lines: [`A foto enviada não pôde ser usada: ${i.reason}`, 'Entre no site da igreja e envie outra.'],
        button: 'Enviar outra foto',
      };
    case 'LAST_DAYS_TEAM':
      return {
        subject: `Últimos dias do álbum — ${album}`,
        heading: 'Últimos dias do álbum',
        lines: [
          `${album} encerra em ${i.untilLabel}. ${
            i.count === undefined
              ? 'O álbum ainda não foi publicado.'
              : `${plural(i.count, 'pacote ainda não foi liberado', 'pacotes ainda não foram liberados')}.`
          }`,
          'Ao encerrar, as fotos que não são destaque nem foram entregues são apagadas.',
        ],
        button: 'Abrir o álbum',
      };
    case 'ENROLLMENTS_PENDING':
      return {
        subject: 'Cadastros de rosto a conferir',
        heading: 'Cadastros de rosto a conferir',
        lines: [`${plural(i.count ?? 0, 'cadastro feito pelo site espera', 'cadastros feitos pelo site esperam')} a conferência da equipe.`],
        button: 'Conferir',
      };
    case 'REMOVAL_REQUEST':
      return {
        subject: `Pedido de retirada de foto — ${album}`,
        heading: 'Pedido de retirada de foto',
        lines: [
          `${i.firstName} pediu para tirar uma foto de ${album}. Ela já saiu da oferta.`,
          'Decida no painel: manter fora, devolver à oferta ou apagar.',
        ],
        button: 'Abrir o álbum',
      };
    case 'PAYMENT_TO_REFUND':
      return {
        subject: 'Pagamento a devolver — fotos do culto',
        heading: 'Pagamento a devolver',
        lines: [`Contribuição de ${i.amountLabel} de ${i.firstName}, em ${album}: ${i.reason}`, 'A devolução é feita à mão, no Asaas.'],
        button: 'Abrir o álbum',
      };
  }
}

/** Nenhum aviso leva foto nem prévia: só texto e o link, que pede login. */
export function buildPhotoNoticeEmail(input: PhotoNoticeEmailInput): EmailMessage {
  const { subject, heading, lines, button } = content(input);
  const team = ['LAST_DAYS_TEAM', 'ENROLLMENTS_PENDING', 'REMOVAL_REQUEST', 'PAYMENT_TO_REFUND'].includes(input.kind);
  const greeting = !team && input.firstName ? [`Olá, ${input.firstName}.`] : [];
  const all = [...greeting, ...lines];
  const url = input.url ? escapeHtml(input.url) : null;
  const html = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; color: #111827;">
    <h1 style="font-size: 20px; margin: 0 0 16px;">${escapeHtml(heading)}</h1>
    ${all.map((l) => `<p style="font-size: 15px; line-height: 1.6; margin: 0 0 12px;">${escapeHtml(l)}</p>`).join('\n    ')}
    ${
      url
        ? `<p style="text-align: center; margin: 24px 0;">
      <a href="${url}" style="display: inline-block; background: #4f46e5; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-size: 15px; font-weight: 600;">${escapeHtml(button)}</a>
    </p>
    <p style="font-size: 13px; line-height: 1.6; color: #6b7280; margin: 0 0 12px;">Se o botão não funcionar, copie este endereço no navegador:<br /><a href="${url}" style="color: #4f46e5; word-break: break-all;">${url}</a></p>`
        : ''
    }
    <p style="font-size: 13px; color: #6b7280; margin: 0;">${escapeHtml(input.churchName)}</p>
  </div>`.trim();
  const text = [heading, '', ...all, ...(input.url ? ['', `${button}:`, input.url] : []), '', input.churchName].join('\n');
  return { to: input.to, subject: subject.replace(/[\r\n]+/g, ' '), html, text };
}
