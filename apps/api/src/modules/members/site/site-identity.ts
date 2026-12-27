import { createParamDecorator, type ExecutionContext, ForbiddenException } from '@nestjs/common';
import type { Member, Tenant } from '@prisma/client';

export type SiteState = 'EMAIL_NOT_VERIFIED' | 'NO_PROFILE' | 'AMBIGUOUS_PROFILE' | 'READY';

export type SiteMember = Pick<Member, 'id' | 'fullName' | 'socialName' | 'email' | 'cpf' | 'birthDate' | 'photoKey'>;

/** Quem está do outro lado: a conta do site e, em `READY`, a ficha ligada a ela. */
export type SiteIdentity = {
  tenant: Tenant;
  siteUserId: string;
  /** E-mail da conta, em minúsculas. Só vale como prova quando `state` não é `EMAIL_NOT_VERIFIED`. */
  email: string;
  state: SiteState;
  member: SiteMember | null;
};

export type ReadySiteIdentity = SiteIdentity & { state: 'READY'; member: SiteMember };

const STATE_MESSAGE: Record<Exclude<SiteState, 'READY'>, string> = {
  EMAIL_NOT_VERIFIED: 'Confirme seu e-mail para continuar.',
  NO_PROFILE: 'Ligue sua conta ao cadastro da igreja para continuar.',
  AMBIGUOUS_PROFILE: 'Não conseguimos abrir seu cadastro. Procure a secretaria.',
};

export function stateError(state: Exclude<SiteState, 'READY'>): ForbiddenException {
  return new ForbiddenException({ state, message: STATE_MESSAGE[state] });
}

export function requireReady(identity: SiteIdentity): ReadySiteIdentity {
  if (identity.state !== 'READY') throw stateError(identity.state);
  if (!identity.member) throw stateError('NO_PROFILE');
  return identity as ReadySiteIdentity;
}

const identityOf = (ctx: ExecutionContext) => ctx.switchToHttp().getRequest<{ siteIdentity: SiteIdentity }>().siteIdentity;

/** Identidade gravada pelo `SiteIdentityGuard`, em qualquer estado. */
export const SiteIdentityParam = createParamDecorator((_: unknown, ctx: ExecutionContext) => identityOf(ctx));

/** Identidade com ficha; fora de `READY`, 403 `{ state, message }`. */
export const ReadyMember = createParamDecorator((_: unknown, ctx: ExecutionContext) => requireReady(identityOf(ctx)));
