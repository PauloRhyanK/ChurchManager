import { Injectable, Logger } from '@nestjs/common';
import { type EmailMessage, Mailer } from '../../mail/mailer';
import { MediaWorkflowSettingsService } from '../settings/media-workflow-settings.service';
import {
  buildInfoRequestedEmail,
  buildNewRequestEmail,
  buildRequestAcceptedEmail,
  buildRequestReceivedEmail,
  buildRequestRejectedEmail,
  buildRequesterCanceledEmail,
  buildRequesterRepliedEmail,
} from './media-request.emails';
import { MediaLinksService } from './request-links';

/** O que todo aviso de pedido precisa saber. */
export type RequestMailContext = {
  tenantId: string;
  churchName: string;
  requestId: string;
  number: number;
  title: string;
  urgent: boolean;
  requesterName: string;
  requesterEmail: string | null;
  trackingUrl: string;
};

/**
 * Avisos por e-mail dos pedidos (tabela "Avisos por e-mail" da seção 4). Chamado só DEPOIS de a
 * transação gravar. Nenhum método rejeita: falha (do `Mailer` ou da leitura da configuração) vai
 * para o log e a ação continua valendo. Sem e-mail do destinatário, não há aviso.
 */
@Injectable()
export class MediaRequestNotifier {
  private readonly logger = new Logger(MediaRequestNotifier.name);

  constructor(
    private readonly mailer: Mailer,
    private readonly links: MediaLinksService,
    private readonly workflow: MediaWorkflowSettingsService,
  ) {}

  /**
   * Solicitante (com o link) e `notifyEmails`. Cada grupo sai por conta própria: falha ao ler a lista da
   * equipe não derruba o "Recebemos o seu pedido".
   */
  async requestReceived(ctx: RequestMailContext): Promise<void> {
    await Promise.all([
      this.deliver(ctx, 'pedido recebido (solicitante)', async () =>
        this.toRequester(ctx, (to) =>
          buildRequestReceivedEmail({ ...this.requesterBase(ctx, to), trackingUrl: ctx.trackingUrl }),
        ),
      ),
      this.deliver(ctx, 'pedido recebido (equipe)', () =>
        this.toTeam(ctx, (base) => buildNewRequestEmail({ ...base, urgent: ctx.urgent })),
      ),
    ]);
  }

  /** Solicitante. */
  infoRequested(ctx: RequestMailContext, message: string): Promise<void> {
    return this.deliver(ctx, 'pedido de informação', async () =>
      this.toRequester(ctx, (to) =>
        buildInfoRequestedEmail({ ...this.requesterBase(ctx, to), message, trackingUrl: ctx.trackingUrl }),
      ),
    );
  }

  /** `notifyEmails`. */
  requesterReplied(ctx: RequestMailContext, body: string): Promise<void> {
    return this.deliver(ctx, 'resposta do solicitante', () =>
      this.toTeam(ctx, (base) => buildRequesterRepliedEmail({ ...base, body })),
    );
  }

  /** `notifyEmails`. */
  requesterCanceled(ctx: RequestMailContext): Promise<void> {
    return this.deliver(ctx, 'cancelamento pelo solicitante', () =>
      this.toTeam(ctx, (base) => buildRequesterCanceledEmail(base)),
    );
  }

  /** Solicitante, com as peças e os prazos. */
  accepted(ctx: RequestMailContext, tasks: { title: string; dueDate: string | null }[]): Promise<void> {
    return this.deliver(ctx, 'pedido aceito', async () =>
      this.toRequester(ctx, (to) =>
        buildRequestAcceptedEmail({ ...this.requesterBase(ctx, to), tasks, trackingUrl: ctx.trackingUrl }),
      ),
    );
  }

  /** Solicitante, com o motivo. */
  rejected(ctx: RequestMailContext, reason: string): Promise<void> {
    return this.deliver(ctx, 'pedido recusado', async () =>
      this.toRequester(ctx, (to) =>
        buildRequestRejectedEmail({ ...this.requesterBase(ctx, to), reason, trackingUrl: ctx.trackingUrl }),
      ),
    );
  }

  private requesterBase(ctx: RequestMailContext, to: string) {
    return { to, churchName: ctx.churchName, number: ctx.number, title: ctx.title, requesterName: ctx.requesterName };
  }

  private toRequester(ctx: RequestMailContext, build: (to: string) => EmailMessage): EmailMessage[] {
    return ctx.requesterEmail ? [build(ctx.requesterEmail)] : [];
  }

  /** Uma mensagem por e-mail de `notifyEmails`, com o link do pedido no painel. */
  private async toTeam(
    ctx: RequestMailContext,
    build: (base: {
      to: string;
      churchName: string;
      number: number;
      title: string;
      requesterName: string;
      panelUrl: string;
    }) => EmailMessage,
  ): Promise<EmailMessage[]> {
    const { notifyEmails } = await this.workflow.get(ctx.tenantId);
    const panelUrl = this.links.panelRequestUrl(ctx.requestId);
    return notifyEmails.map((to) =>
      build({ to, churchName: ctx.churchName, number: ctx.number, title: ctx.title, requesterName: ctx.requesterName, panelUrl }),
    );
  }

  /** Monta e envia tudo em paralelo; cada falha vai para o log (sem o endereço) e nada rejeita. */
  private async deliver(ctx: RequestMailContext, what: string, build: () => Promise<EmailMessage[]>): Promise<void> {
    const where = `pedido ${ctx.number} (tenant ${ctx.tenantId})`;
    let messages: EmailMessage[];
    try {
      messages = await build();
    } catch (error) {
      this.logger.error(`Falha ao preparar o aviso de ${what} do ${where}: ${error}`);
      return;
    }
    // `async` também transforma em rejeição um `send` que lance sem devolver promessa.
    const results = await Promise.allSettled(messages.map(async (m) => this.mailer.send(m)));
    for (const result of results) {
      if (result.status === 'rejected') {
        this.logger.error(`Falha ao enviar o aviso de ${what} do ${where}: ${result.reason}`);
      }
    }
  }
}
