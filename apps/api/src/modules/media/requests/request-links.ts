import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  buildOnboardingUrl,
  resolveAdminWebBaseUrl,
} from '../../access/onboarding-url';

export function whatsappUrl(phone: string, text: string): string {
  return `https://wa.me/55${phone}?text=${encodeURIComponent(text)}`;
}

@Injectable()
export class MediaLinksService {
  constructor(private readonly config: ConfigService) {}

  briefingUrl(slug: string): string {
    return this.url(`/p/${slug}/briefing`);
  }

  trackingUrl(slug: string, token: string): string {
    return this.url(`/p/${slug}/pedido/${token}`);
  }

  panelRequestUrl(id: string): string {
    return this.url(`/midia/pedidos/${id}`);
  }

  approvalUrl(slug: string, token: string): string {
    return this.url(`/p/${slug}/aprovacao/${token}`);
  }

  panelVersionUrl(taskId: string, deliverableId: string): string {
    return this.url(`/midia/demandas/${taskId}/versao/${deliverableId}`);
  }

  panelTaskUrl(id: string): string {
    return this.url(`/midia/demandas/${id}`);
  }

  panelTasksUrl(): string {
    return this.url('/midia/demandas');
  }

  panelRulesUrl(): string {
    return this.url('/midia/configuracoes?aba=regras');
  }

  private url(path: string): string {
    const base = resolveAdminWebBaseUrl({
      adminWebBaseUrl: this.config.get<string>('ADMIN_WEB_BASE_URL'),
      adminCorsOrigin: this.config.get<string>('ADMIN_CORS_ORIGIN'),
    });
    return buildOnboardingUrl(base, path);
  }
}
