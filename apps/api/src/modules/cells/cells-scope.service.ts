import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { isSuperRole } from '../access/permissions';
import type { AuthUser } from '../auth/auth-user';

export type CellScope = {
  /** Vê e edita todas as células (administração, secretaria, pastor). */
  all: boolean;
  memberId: string | null;
  /** Células em que a pessoa é líder/auxiliar. */
  ledCellIds: string[];
};

/**
 * Escopo do usuário nas células: quem é líder (ou auxiliar) de alguma célula só enxerga e edita
 * as próprias; quem não é líder de nenhuma (e tem a permissão) vê todas. Administrador vê todas.
 */
@Injectable()
export class CellsScopeService {
  constructor(private readonly prisma: PrismaService) {}

  async of(user: AuthUser): Promise<CellScope> {
    const admin = await this.prisma.adminUser.findFirst({
      where: { id: user.userId, tenantId: user.tenantId },
      select: { memberId: true },
    });
    const memberId = admin?.memberId ?? null;
    let ledCellIds: string[] = [];
    if (memberId) {
      const rows = await this.prisma.cellLeader.findMany({
        where: { tenantId: user.tenantId, memberId },
        select: { cellId: true },
      });
      ledCellIds = rows.map((r) => r.cellId);
    }
    return { all: isSuperRole(user.role) || ledCellIds.length === 0, memberId, ledCellIds };
  }

  /** Confere que a célula é do tenant e que o escopo a alcança. */
  async assertCell(user: AuthUser, cellId: string, scope?: CellScope) {
    const sc = scope ?? (await this.of(user));
    const cell = await this.prisma.cell.findFirst({ where: { id: cellId, tenantId: user.tenantId } });
    if (!cell || (!sc.all && !sc.ledCellIds.includes(cellId))) throw new NotFoundException('Célula não encontrada.');
    return { cell, scope: sc };
  }

  assertManager(scope: CellScope) {
    if (!scope.all) throw new ForbiddenException('Apenas a coordenação das células pode fazer esta alteração.');
  }
}
