import { Injectable } from '@nestjs/common';
import { CryptoService } from '../../../common/crypto.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { generateAccessToken } from '../../access/access-token.util';
import { MediaLinksService, whatsappUrl } from '../requests/request-links';
import { hashTrackingToken } from '../requests/request-tokens';

/** SHA-256 em hex: no banco fica o hash, para buscar, e o token cifrado, para remontar o link. */
export const hashApprovalToken = (token: string): string => hashTrackingToken(token);

/** O link do aprovador externo: um token por etapa. */
@Injectable()
export class ApprovalLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly links: MediaLinksService,
  ) {}

  issue(): { token: string; tokenHash: string; tokenEnc: string } {
    const token = generateAccessToken();
    return { token, tokenHash: hashApprovalToken(token), tokenEnc: this.crypto.encrypt(token) };
  }

  urlOf(tenantSlug: string, tokenEnc: string): string {
    return this.links.approvalUrl(tenantSlug, this.crypto.decrypt(tokenEnc));
  }

  /** Conversa do WhatsApp com a mensagem pronta; sem telefone, `null`. */
  whatsappOf(phone: string | null, url: string, piece: { taskTitle: string; version: number }): string | null {
    if (!phone) return null;
    return whatsappUrl(phone, `Olá! "${piece.taskTitle}" (versão ${piece.version}) está pronta para você aprovar: ${url}`);
  }
}
