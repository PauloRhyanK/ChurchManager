import { escapeHtml } from '../../mail/html';
import type { EmailMessage } from '../../mail/mailer';

/** Aviso de lote recebido por link de envio. O contato de quem enviou não entra (nem chega aqui). */
export function buildUploadBatchNoticeEmail(input: {
  to: string;
  churchName: string;
  linkTitle: string;
  senderName: string;
  received: number;
  receivedUrl: string;
}): EmailMessage {
  const files = input.received === 1 ? '1 arquivo' : `${input.received} arquivos`;
  const url = escapeHtml(input.receivedUrl);
  const html = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; color: #111827;">
    <h1 style="font-size: 20px; margin: 0 0 16px;">Novo envio recebido</h1>
    <p style="font-size: 15px; line-height: 1.6; margin: 0 0 24px;">
      <strong>${escapeHtml(input.senderName)}</strong> enviou <strong>${files}</strong> pelo link
      <strong>${escapeHtml(input.linkTitle)}</strong>, de ${escapeHtml(input.churchName)}.
    </p>
    <p style="text-align: center; margin: 0 0 24px;">
      <a href="${url}" style="display: inline-block; background: #4f46e5; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-size: 15px; font-weight: 600;">
        Abrir Recebidos
      </a>
    </p>
    <p style="font-size: 13px; line-height: 1.6; color: #6b7280; margin: 0;">
      Caso o botão não funcione, copie e cole este endereço no navegador:<br />
      <a href="${url}" style="color: #4f46e5; word-break: break-all;">${url}</a>
    </p>
  </div>`.trim();
  const text = [
    `${input.senderName} enviou ${files} pelo link ${input.linkTitle}, de ${input.churchName}.`,
    '',
    'Abra Recebidos:',
    input.receivedUrl,
  ].join('\n');
  return { to: input.to, subject: `Novo envio recebido: ${input.linkTitle}`, html, text };
}
