import { BadRequestException, Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../../prisma/prisma.service';
import type { PutSettingsDto } from './dto/ledger.dto';

export interface LedgerSettingsView {
  approvalThresholdCents: number | null;
  gatewayAccountId: string | null;
  cotasCategoryId: string | null;
  eventsCategoryId: string | null;
  titheCategoryId: string | null;
  offeringCategoryId: string | null;
  mediaPhotosCategoryId: string | null;
  remittancePercentBps: number | null;
}

const EMPTY: LedgerSettingsView = {
  approvalThresholdCents: null,
  gatewayAccountId: null,
  cotasCategoryId: null,
  eventsCategoryId: null,
  titheCategoryId: null,
  offeringCategoryId: null,
  mediaPhotosCategoryId: null,
  remittancePercentBps: null,
};

const SELECT = {
  approvalThresholdCents: true,
  gatewayAccountId: true,
  cotasCategoryId: true,
  eventsCategoryId: true,
  titheCategoryId: true,
  offeringCategoryId: true,
  mediaPhotosCategoryId: true,
  remittancePercentBps: true,
} as const;

@Injectable()
export class LedgerSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Configurações da igreja (valores vazios se ainda não houver linha). */
  async get(tenantId: string): Promise<LedgerSettingsView> {
    const row = await this.prisma.ledgerSettings.findUnique({ where: { tenantId }, select: SELECT });
    return row ?? { ...EMPTY };
  }

  async put(tenantId: string, actorId: string, dto: PutSettingsDto): Promise<LedgerSettingsView> {
    const before = await this.get(tenantId);
    const data: LedgerSettingsView = {
      approvalThresholdCents: dto.approvalThresholdCents ?? null,
      gatewayAccountId: dto.gatewayAccountId ?? null,
      cotasCategoryId: dto.cotasCategoryId ?? null,
      eventsCategoryId: dto.eventsCategoryId ?? null,
      titheCategoryId: dto.titheCategoryId ?? null,
      offeringCategoryId: dto.offeringCategoryId ?? null,
      // A aba Geral reenvia as configurações sem este campo: ausente não apaga a escolha.
      mediaPhotosCategoryId: dto.mediaPhotosCategoryId === undefined ? before.mediaPhotosCategoryId : dto.mediaPhotosCategoryId,
      remittancePercentBps: dto.remittancePercentBps ?? null,
    };
    if (data.gatewayAccountId) {
      const acc = await this.prisma.ledgerAccount.findFirst({ where: { id: data.gatewayAccountId, tenantId }, select: { kind: true } });
      if (!acc) throw new BadRequestException('Conta de recebimento não encontrada.');
      // A ponte só lança em conta desse tipo: aceitar outra deixaria os pagamentos fora do livro sem aviso.
      if (acc.kind !== 'GATEWAY') throw new BadRequestException('Escolha uma conta do tipo recebimento on-line.');
    }
    const catIds = [
      data.cotasCategoryId,
      data.eventsCategoryId,
      data.titheCategoryId,
      data.offeringCategoryId,
      data.mediaPhotosCategoryId,
    ].filter((x): x is string => !!x);
    if (catIds.length) {
      const found = await this.prisma.ledgerCategory.count({ where: { tenantId, id: { in: [...new Set(catIds)] } } });
      if (found !== new Set(catIds).size) throw new BadRequestException('Categoria padrão não encontrada.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.ledgerSettings.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data });
      await this.audit.record(
        { tenantId, actor: { id: actorId }, module: 'ledger', entityType: 'LedgerSettings', entityId: tenantId, action: 'UPDATE', before, after: data },
        tx,
      );
    });
    return data;
  }
}
