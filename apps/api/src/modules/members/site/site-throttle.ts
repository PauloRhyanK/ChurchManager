import { createHash } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { ParticipantSecretGuard } from '../../events/participant-secret.guard';
import { participantSecret } from './site-rules';

type TrackedRequest = { ip?: string; headers: Record<string, unknown> };

function hasValidSecret(req: TrackedRequest): boolean {
  if (!participantSecret()) return false;
  try {
    return new ParticipantSecretGuard().canActivate({
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext);
  } catch {
    return false;
  }
}

/** Conta por conta do site só com o segredo válido; senão por IP, para o cabeçalho não servir de fuga. */
export function siteUserTracker(req: { ip?: string; headers: Record<string, unknown> }): string {
  const id = req.headers['x-site-user-id'];
  return typeof id === 'string' && isUUID(id) && hasValidSecret(req) ? `site-user:${id.toLowerCase()}` : (req.ip ?? 'sem-ip');
}

type PerPerson = {
  public: {
    limit: number;
    ttl: number;
    getTracker: typeof siteUserTracker;
    generateKey?: (context: ExecutionContext, tracker: string, throttler: string) => string;
  };
};

/** Para `@Throttle`. Com `group`, as rotas do mesmo grupo dividem a contagem; sem ele, cada rota tem a sua. */
export function perPerson(limit: number, ttl: number, group?: string): PerPerson {
  const base = { limit, ttl, getTracker: siteUserTracker };
  if (!group) return { public: base };
  return {
    public: {
      ...base,
      generateKey: (_context, tracker, throttler) =>
        createHash('sha256').update(`member-area:${group}:${throttler}:${tracker}`).digest('hex'),
    },
  };
}
