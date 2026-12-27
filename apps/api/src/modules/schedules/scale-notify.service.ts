import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { escapeHtml } from '../mail/html';
import { Mailer } from '../mail/mailer';
import { buildOnboardingUrl, resolveAdminWebBaseUrl } from '../access/onboarding-url';
import { localParts } from './schedules.shared';

export interface AssignmentLine {
  eventName: string;
  startsAt: Date;
  roleName: string;
  ministryName: string;
  /** Link público de confirmação (sem login) deste voluntariado. */
  confirmUrl?: string;
}

const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

export function formatWhen(d: Date): string {
  const p = localParts(d);
  const [y, m, day] = p.date.split('-');
  return `${WEEKDAYS[p.weekday]}, ${day}/${m}/${y} às ${p.time}`;
}

@Injectable()
export class ScaleNotifyService {
  private readonly logger = new Logger(ScaleNotifyService.name);

  constructor(
    private readonly mailer: Mailer,
    private readonly config: ConfigService,
  ) {}

  /** Link do painel (Minhas escalas), usado no e-mail e no "copiar link" do WhatsApp. */
  panelUrl(): string {
    const base = resolveAdminWebBaseUrl({
      adminWebBaseUrl: this.config.get<string>('ADMIN_WEB_BASE_URL'),
      adminCorsOrigin: this.config.get<string>('ADMIN_CORS_ORIGIN'),
    });
    return buildOnboardingUrl(base, '/escalas/minhas');
  }

  /** Link público (sem login) para confirmar ou recusar um voluntariado. */
  confirmUrl(token: string): string {
    const base = resolveAdminWebBaseUrl({
      adminWebBaseUrl: this.config.get<string>('ADMIN_WEB_BASE_URL'),
      adminCorsOrigin: this.config.get<string>('ADMIN_CORS_ORIGIN'),
    });
    return buildOnboardingUrl(base, `/escala/confirmar/${token}`);
  }

  /** E-mail livre (trocas). Falha de envio não derruba a operação. */
  send(message: { to: string; subject: string; html: string; text: string }): Promise<boolean> {
    return this.safeSend(message);
  }

  /** Devolve `true` se o e-mail saiu. Falha de envio não derruba a escala. */
  async sendAssignments(to: string, name: string, churchName: string, lines: AssignmentLine[], autoConfirmed: boolean) {
    const items = lines
      .map(
        (l) =>
          `<li><strong>${escapeHtml(l.eventName)}</strong> — ${escapeHtml(formatWhen(l.startsAt))}<br/>${escapeHtml(l.ministryName)}: ${escapeHtml(l.roleName)}${l.confirmUrl ? `<br/><a href="${escapeHtml(l.confirmUrl)}">Confirmar ou recusar sem entrar no painel</a>` : ''}</li>`,
      )
      .join('');
    const url = this.panelUrl();
    const intro = autoConfirmed
      ? 'Você foi escalado(a) e sua presença já está confirmada:'
      : 'Você foi escalado(a). Abra o painel para confirmar ou recusar:';
    return this.safeSend({
      to,
      subject: `Você foi escalado(a) — ${churchName}`,
      html: `<p>Olá, ${escapeHtml(name)}!</p><p>${intro}</p><ul>${items}</ul><p><a href="${escapeHtml(url)}">Abrir minhas escalas</a></p>`,
      text: `Olá, ${name}! ${intro}\n${lines.map((l) => `- ${l.eventName}, ${formatWhen(l.startsAt)} (${l.ministryName}: ${l.roleName})${l.confirmUrl ? ` ${l.confirmUrl}` : ''}`).join('\n')}\n${url}`,
    });
  }

  async sendRemoval(to: string, name: string, churchName: string, line: AssignmentLine) {
    return this.safeSend({
      to,
      subject: `Escala removida — ${churchName}`,
      html: `<p>Olá, ${escapeHtml(name)}!</p><p>Você foi retirado(a) da escala de <strong>${escapeHtml(line.eventName)}</strong> (${escapeHtml(formatWhen(line.startsAt))}), função ${escapeHtml(line.roleName)}.</p>`,
      text: `Olá, ${name}! Você foi retirado(a) da escala de ${line.eventName} (${formatWhen(line.startsAt)}), função ${line.roleName}.`,
    });
  }

  private async safeSend(message: { to: string; subject: string; html: string; text: string }): Promise<boolean> {
    try {
      await this.mailer.send(message);
      return true;
    } catch (error) {
      this.logger.error(`Falha ao enviar e-mail de escala para ${message.to}: ${error}`);
      return false;
    }
  }
}
