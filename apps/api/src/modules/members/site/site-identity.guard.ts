import { BadRequestException, CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { isEmail, isUUID } from 'class-validator';
import { TenantsService } from '../../tenants/tenants.service';
import type { SiteIdentity } from './site-identity';
import { SiteIdentityService } from './site-identity.service';
import { participantSecret } from './site-rules';

export const SITE_USER_ID_HEADER = 'x-site-user-id';
export const SITE_USER_EMAIL_HEADER = 'x-site-user-email';
export const SITE_EMAIL_VERIFIED_HEADER = 'x-site-email-verified';

/**
 * Identidade de quem usa o site, dita pelo servidor do site. Use sempre DEPOIS do
 * `ParticipantSecretGuard`: é o segredo que torna os cabeçalhos confiáveis. Sem segredo configurado
 * responde 401 em qualquer ambiente, porque aqui há dado de ficha.
 */
@Injectable()
export class SiteIdentityGuard implements CanActivate {
  constructor(
    private readonly tenants: TenantsService,
    private readonly identity: SiteIdentityService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!participantSecret()) throw new UnauthorizedException('Acesso não autorizado');
    const http = context.switchToHttp();
    const req = http.getRequest<{
      headers: Record<string, unknown>;
      params: { slug: string };
      siteIdentity?: SiteIdentity;
    }>();
    http.getResponse<{ setHeader?: (k: string, v: string) => void } | undefined>()?.setHeader?.('Cache-Control', 'private, no-store');
    const userId = req.headers[SITE_USER_ID_HEADER];
    const email = req.headers[SITE_USER_EMAIL_HEADER];
    const verified = req.headers[SITE_EMAIL_VERIFIED_HEADER];
    if (typeof userId !== 'string' || !isUUID(userId)) throw new BadRequestException(`Cabeçalho ${SITE_USER_ID_HEADER} ausente ou inválido`);
    if (typeof email !== 'string' || !isEmail(email.trim())) {
      throw new BadRequestException(`Cabeçalho ${SITE_USER_EMAIL_HEADER} ausente ou inválido`);
    }
    if (verified !== 'true' && verified !== 'false') {
      throw new BadRequestException(`Cabeçalho ${SITE_EMAIL_VERIFIED_HEADER} ausente ou inválido`);
    }
    const tenant = await this.tenants.findBySlugOrThrow(req.params.slug);
    req.siteIdentity = await this.identity.resolve(tenant, {
      userId: userId.toLowerCase(),
      email,
      emailVerified: verified === 'true',
    });
    return true;
  }
}
