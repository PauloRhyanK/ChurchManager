import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PrivateStorageService } from '../storage/private-storage.service';

export type MemberInfo = {
  id: string;
  name: string;
  fullName: string;
  phone: string | null;
  phoneIsWhatsapp: boolean;
  birthDate: string | null;
  status: string;
};

/** Acesso à ficha de pessoa (`Member`) sem relação no schema: tudo por UUID validado aqui. */
@Injectable()
export class CellsCommonService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
  ) {}

  async memberMap(tenantId: string, ids: Array<string | null | undefined>): Promise<Map<string, MemberInfo>> {
    const unique = [...new Set(ids.filter((v): v is string => !!v))];
    const map = new Map<string, MemberInfo>();
    if (!unique.length) return map;
    const rows = await this.prisma.member.findMany({
      where: { tenantId, id: { in: unique } },
      select: {
        id: true,
        fullName: true,
        socialName: true,
        phone: true,
        phoneIsWhatsapp: true,
        birthDate: true,
        status: true,
      },
    });
    for (const m of rows) {
      map.set(m.id, {
        id: m.id,
        name: m.socialName || m.fullName,
        fullName: m.fullName,
        phone: m.phone,
        phoneIsWhatsapp: m.phoneIsWhatsapp,
        birthDate: m.birthDate ? m.birthDate.toISOString().slice(0, 10) : null,
        status: m.status,
      });
    }
    return map;
  }

  /** Falha se algum id não for de uma pessoa (ativa, não arquivada) do tenant. */
  async assertMembers(tenantId: string, ids: Array<string | null | undefined>) {
    const unique = [...new Set(ids.filter((v): v is string => !!v))];
    if (!unique.length) return;
    const count = await this.prisma.member.count({ where: { tenantId, archivedAt: null, id: { in: unique } } });
    if (count !== unique.length) throw new BadRequestException('Alguma das pessoas informadas não foi encontrada.');
  }

  async assertBranch(tenantId: string, branchId: string | null | undefined) {
    if (!branchId) return;
    const b = await this.prisma.churchBranch.findFirst({ where: { id: branchId, tenantId }, select: { id: true } });
    if (!b) throw new BadRequestException('Filial não encontrada.');
  }

  async signedUrl(key: string | null | undefined): Promise<string | null> {
    if (!key) return null;
    try {
      return await this.storage.getSignedUrl(key);
    } catch {
      return null;
    }
  }
}
