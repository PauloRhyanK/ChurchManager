import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { GoneException, Injectable } from '@nestjs/common';
import { CryptoService } from '../../../common/crypto.service';
import { REQUEST_LIMITS } from './request-rules';

export function newTrackingToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashTrackingToken(token) };
}

export function hashTrackingToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class MediaFormTokenService {
  constructor(private readonly crypto: CryptoService) {}

  issue(
    tenantId: string,
    now: Date = new Date(),
  ): { formToken: string; batchId: string } {
    const batchId = randomUUID();
    const e = now.getTime() + REQUEST_LIMITS.formTokenMinutes * 60_000;
    const formToken = this.crypto.encrypt(
      JSON.stringify({ t: tenantId, b: batchId, e }),
    );
    return { formToken, batchId };
  }

  verify(
    formToken: string,
    tenantId: string,
    now: Date = new Date(),
  ): { batchId: string } {
    const gone = () =>
      new GoneException('Formulário expirado. Recarregue a página.');
    let data: unknown;
    try {
      data = JSON.parse(this.crypto.decrypt(formToken));
    } catch {
      throw gone();
    }
    const d = data as { t?: unknown; b?: unknown; e?: unknown } | null;
    if (
      !d ||
      typeof d !== 'object' ||
      typeof d.t !== 'string' ||
      typeof d.b !== 'string' ||
      typeof d.e !== 'number' ||
      d.t !== tenantId ||
      now.getTime() > d.e
    ) {
      throw gone();
    }
    return { batchId: d.b };
  }
}
