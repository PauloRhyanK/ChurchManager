import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { ScaleDb } from './schedules.shared';

/** Grava o histórico de alterações do evento (a tela fica para a Onda 3). */
@Injectable()
export class ScaleHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async actorName(userId: string | null | undefined): Promise<string | null> {
    if (!userId) return null;
    const u = await this.prisma.adminUser.findUnique({ where: { id: userId }, select: { name: true, email: true } });
    return u?.name || u?.email || null;
  }

  async add(
    tenantId: string,
    eventId: string,
    actor: { id?: string | null; name?: string | null } | null,
    kind: string,
    description: string,
    db: ScaleDb | PrismaService = this.prisma,
  ): Promise<void> {
    const name = actor?.name ?? (await this.actorName(actor?.id));
    await db.scaleEventHistory.create({
      data: {
        tenantId,
        eventId,
        actorId: actor?.id ?? null,
        actorName: name,
        kind,
        description: description.slice(0, 500),
      },
    });
  }
}
