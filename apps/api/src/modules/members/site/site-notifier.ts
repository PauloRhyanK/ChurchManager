import { Injectable, Logger } from '@nestjs/common';
import { escapeHtml } from '../../mail/html';
import { Mailer } from '../../mail/mailer';
import { normalizeEmail } from './site-rules';

/**
 * Avisos por e-mail da ligação de conta. Chamado depois de a transação gravar; nenhum método rejeita,
 * e a falha vai para o log sem o endereço. As mensagens não levam CPF nem outro dado da ficha.
 */
@Injectable()
export class SiteNotifier {
  private readonly logger = new Logger(SiteNotifier.name);

  constructor(private readonly mailer: Mailer) {}

  /** Para a conta e, se for outro endereço, para o que já estava na ficha. */
  async linked(churchName: string, accountEmail: string | null, memberEmail: string | null): Promise<void> {
    const to = new Set([normalizeEmail(accountEmail), normalizeEmail(memberEmail)].filter(Boolean));
    await Promise.all(
      [...to].map((address) =>
        this.deliver(address, 'conta ligada', churchName, 'Conta do site ligada ao seu cadastro', [
          'Uma conta do site foi ligada ao seu cadastro.',
          'Se não foi você, fale com a secretaria.',
        ]),
      ),
    );
  }

  async rejected(churchName: string, accountEmail: string | null): Promise<void> {
    const to = normalizeEmail(accountEmail);
    if (!to) return;
    await this.deliver(to, 'pedido recusado', churchName, 'Sobre o seu pedido no site', [
      'Não conseguimos confirmar seu cadastro. Procure a secretaria.',
    ]);
  }

  private async deliver(to: string, kind: string, churchName: string, heading: string, lines: string[]): Promise<void> {
    try {
      const body = lines.map((l) => `<p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px;">${escapeHtml(l)}</p>`).join('\n    ');
      await this.mailer.send({
        to,
        subject: `${heading} — ${churchName}`,
        html: `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; color: #111827;">
    <h1 style="font-size: 20px; margin: 0 0 16px;">${escapeHtml(heading)}</h1>
    ${body}
    <p style="font-size: 13px; line-height: 1.6; color: #6b7280; margin: 0;">${escapeHtml(churchName)}</p>
  </div>`.trim(),
        text: [heading, ...lines, churchName].join('\n\n'),
      });
    } catch (error) {
      this.logger.error(`Aviso de "${kind}" não enviado: ${error instanceof Error ? error.name : 'erro'}`);
    }
  }
}
