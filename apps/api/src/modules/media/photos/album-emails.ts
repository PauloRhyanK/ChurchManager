import { escapeHtml } from '../../mail/html';
import type { EmailMessage } from '../../mail/mailer';

/** Data do calendário de São Paulo, `dd/mm/aaaa`. */
const day = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const photosLabel = (n: number) => (n === 1 ? '1 foto' : `${n} fotos`);

/** Nenhum dos avisos leva foto: só os números e o link do álbum, que pede login. */
function message(input: { to: string; subject: string; heading: string; lines: string[]; albumUrl: string }): EmailMessage {
  const url = escapeHtml(input.albumUrl);
  const html = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; color: #111827;">
    <h1 style="font-size: 20px; margin: 0 0 16px;">${escapeHtml(input.heading)}</h1>
    ${input.lines.map((l) => `<p style="font-size: 15px; line-height: 1.6; margin: 0 0 12px;">${escapeHtml(l)}</p>`).join('\n    ')}
    <p style="text-align: center; margin: 24px 0;">
      <a href="${url}" style="display: inline-block; background: #4f46e5; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-size: 15px; font-weight: 600;">
        Abrir o álbum
      </a>
    </p>
    <p style="font-size: 13px; line-height: 1.6; color: #6b7280; margin: 0;">
      Caso o botão não funcione, copie e cole este endereço no navegador:<br />
      <a href="${url}" style="color: #4f46e5; word-break: break-all;">${url}</a>
    </p>
  </div>`.trim();
  const text = [input.heading, '', ...input.lines, '', 'Abra o álbum:', input.albumUrl].join('\n');
  return { to: input.to, subject: input.subject, html, text };
}

export function buildCurationFinishedEmail(input: {
  to: string;
  albumTitle: string;
  albumUrl: string;
  photos: number;
  highlights: number;
  excluded: number;
  closesAt: Date;
}): EmailMessage {
  return message({
    to: input.to,
    subject: `Curadoria concluída · ${input.albumTitle}`,
    heading: 'Curadoria concluída',
    albumUrl: input.albumUrl,
    lines: [
      `${input.albumTitle}: ${photosLabel(input.photos)}, ${input.highlights} em destaque no acervo e ${input.excluded} fora da oferta.`,
      `Encerramento previsto para ${day(input.closesAt)}.`,
    ],
  });
}

export function buildAlbumOverdueEmail(input: {
  to: string;
  albumTitle: string;
  albumUrl: string;
  closesAt: Date;
  photos: number;
}): EmailMessage {
  return message({
    to: input.to,
    subject: `Prazo de guarda vencido · ${input.albumTitle}`,
    heading: 'Prazo de guarda vencido',
    albumUrl: input.albumUrl,
    lines: [
      `O prazo de guarda de ${input.albumTitle} venceu em ${day(input.closesAt)}. O álbum ainda tem ${photosLabel(input.photos)}.`,
      'Nada foi apagado. Encerrar o álbum é com a coordenação.',
    ],
  });
}

/** Só quantidades: nenhum nome sai por e-mail. */
export function buildRecognitionDoneEmail(input: {
  to: string;
  albumTitle: string;
  albumUrl: string;
  people: number;
  pending: number;
}): EmailMessage {
  const found = input.people === 1 ? '1 pessoa encontrada' : `${input.people} pessoas encontradas`;
  const waiting = input.pending === 0 ? 'Nada a conferir.' : input.pending === 1 ? '1 ligação a conferir.' : `${input.pending} ligações a conferir.`;
  return message({
    to: input.to,
    subject: `Reconhecimento concluído · ${input.albumTitle}`,
    heading: 'Reconhecimento concluído',
    albumUrl: input.albumUrl,
    lines: [`${input.albumTitle}: ${found}. ${waiting}`],
  });
}
