import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import type { ScaleDb } from './schedules.shared';

export function hashScaleToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Tokens do link público de confirmação (só o hash fica no banco). */
@Injectable()
export class ScaleTokensService {
  constructor(private readonly prisma: PrismaService) {}

  /** Gera um token novo por voluntariado e apaga os anteriores. Validade: definida por quem chama (fim do evento + 1 dia). */
  async issueMany(
    tenantId: string,
    items: { volunteeringId: string; expiresAt: Date }[],
    db: ScaleDb | PrismaService = this.prisma,
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!items.length) return out;
    await db.scaleVolunteeringToken.deleteMany({ where: { tenantId, volunteeringId: { in: items.map((i) => i.volunteeringId) } } });
    for (const i of items) {
      const token = randomBytes(32).toString('base64url');
      await db.scaleVolunteeringToken.create({
        data: { tenantId, volunteeringId: i.volunteeringId, tokenHash: hashScaleToken(token), expiresAt: i.expiresAt },
      });
      out.set(i.volunteeringId, token);
    }
    return out;
  }
}
