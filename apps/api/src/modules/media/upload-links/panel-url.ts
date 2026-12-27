import type { ConfigService } from '@nestjs/config';
import { buildOnboardingUrl, resolveAdminWebBaseUrl } from '../../access/onboarding-url';

/** Endereço completo de uma página do painel (inclusive as públicas, `/p/...`). */
export function panelUrl(config: ConfigService, path: string): string {
  const base = resolveAdminWebBaseUrl({
    adminWebBaseUrl: config.get<string>('ADMIN_WEB_BASE_URL'),
    adminCorsOrigin: config.get<string>('ADMIN_CORS_ORIGIN'),
  });
  return buildOnboardingUrl(base, path);
}
