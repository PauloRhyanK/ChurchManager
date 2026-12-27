import { ForbiddenException, Injectable } from '@nestjs/common';
import { CryptoService } from '../../../common/crypto.service';
import { BATCH_TOKEN_TTL_MS } from './upload-links.rules';

/**
 * Sessão de envio de uma pessoa: lote e link cifrados, com validade de 12 horas. Qualquer defeito
 * responde 403 (D2): 500 seria erro nosso e 401 derrubaria o login do painel no mesmo navegador.
 */
@Injectable()
export class BatchTokenService {
  constructor(private readonly crypto: CryptoService) {}

  issue(input: { batchId: string; linkId: string }, now: Date = new Date()): string {
    return this.crypto.encrypt(JSON.stringify({ b: input.batchId, l: input.linkId, e: now.getTime() + BATCH_TOKEN_TTL_MS }));
  }

  verify(token: string, linkId: string, now: Date = new Date()): { batchId: string } {
    let data: { b?: unknown; l?: unknown; e?: unknown } | null = null;
    try {
      data = JSON.parse(this.crypto.decrypt(token));
    } catch {
      // cai na recusa abaixo
    }
    if (typeof data?.b !== 'string' || data.l !== linkId || typeof data.e !== 'number' || now.getTime() >= data.e) {
      throw new ForbiddenException('Sessão de envio expirada. Recomece.');
    }
    return { batchId: data.b };
  }
}
