import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MinistrySettingsDto, SettingsDto } from './dto/schedules.dto';
import { notFound } from './schedules.shared';

export interface ResolvedScaleSettings {
  autoConfirm: boolean;
  swapAllowed: boolean;
  swapDeadlineDays: number;
  maxDaysPerWeek: number;
  blockOnWeeklyLimit: boolean;
  requireRoleValidation: boolean;
  oneSchedulePerDay: boolean;
  notifyLeadersOnSwap: boolean;
  swapRequiresApproval: boolean;
}

export const DEFAULT_SETTINGS: ResolvedScaleSettings = {
  autoConfirm: false,
  swapAllowed: true,
  swapDeadlineDays: 2,
  maxDaysPerWeek: 2,
  blockOnWeeklyLimit: false,
  requireRoleValidation: false,
  oneSchedulePerDay: false,
  notifyLeadersOnSwap: true,
  swapRequiresApproval: false,
};

const OVERRIDABLE = [
  'autoConfirm',
  'swapAllowed',
  'swapDeadlineDays',
  'maxDaysPerWeek',
  'requireRoleValidation',
  'oneSchedulePerDay',
  'swapRequiresApproval',
] as const;

@Injectable()
export class ScaleSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async tenantSettings(tenantId: string): Promise<ResolvedScaleSettings> {
    const row = await this.prisma.scaleSettings.findUnique({ where: { tenantId } });
    if (!row) return { ...DEFAULT_SETTINGS };
    return {
      autoConfirm: row.autoConfirm,
      swapAllowed: row.swapAllowed,
      swapDeadlineDays: row.swapDeadlineDays,
      maxDaysPerWeek: row.maxDaysPerWeek,
      blockOnWeeklyLimit: row.blockOnWeeklyLimit,
      requireRoleValidation: row.requireRoleValidation,
      oneSchedulePerDay: row.oneSchedulePerDay,
      notifyLeadersOnSwap: row.notifyLeadersOnSwap,
      swapRequiresApproval: row.swapRequiresApproval,
    };
  }

  /** Valor efetivo: o do ministério quando definido, senão o da igreja. */
  async resolve(tenantId: string, ministryId: string | null): Promise<ResolvedScaleSettings> {
    const base = await this.tenantSettings(tenantId);
    if (!ministryId) return base;
    const row = await this.prisma.scaleMinistrySettings.findUnique({
      where: { tenantId_ministryId: { tenantId, ministryId } },
    });
    if (!row) return base;
    const out = { ...base };
    for (const k of OVERRIDABLE) {
      const v = row[k];
      if (v !== null && v !== undefined) (out as Record<string, unknown>)[k] = v;
    }
    return out;
  }

  async overview(tenantId: string) {
    const [tenant, ministries, rows] = await Promise.all([
      this.tenantSettings(tenantId),
      this.prisma.ministry.findMany({
        where: { tenantId, active: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true },
      }),
      this.prisma.scaleMinistrySettings.findMany({ where: { tenantId } }),
    ]);
    const byMinistry = new Map(rows.map((r) => [r.ministryId, r]));
    return {
      tenant,
      ministries: ministries.map((m) => {
        const r = byMinistry.get(m.id);
        return {
          ministryId: m.id,
          name: m.name,
          autoConfirm: r?.autoConfirm ?? null,
          swapAllowed: r?.swapAllowed ?? null,
          swapDeadlineDays: r?.swapDeadlineDays ?? null,
          maxDaysPerWeek: r?.maxDaysPerWeek ?? null,
          requireRoleValidation: r?.requireRoleValidation ?? null,
          oneSchedulePerDay: r?.oneSchedulePerDay ?? null,
          swapRequiresApproval: r?.swapRequiresApproval ?? null,
        };
      }),
    };
  }

  async updateTenant(tenantId: string, actorId: string, dto: SettingsDto) {
    const data = {
      ...(dto.autoConfirm !== undefined && { autoConfirm: dto.autoConfirm }),
      ...(dto.swapAllowed !== undefined && { swapAllowed: dto.swapAllowed }),
      ...(dto.swapDeadlineDays !== undefined && { swapDeadlineDays: dto.swapDeadlineDays }),
      ...(dto.maxDaysPerWeek !== undefined && { maxDaysPerWeek: dto.maxDaysPerWeek }),
      ...(dto.blockOnWeeklyLimit !== undefined && { blockOnWeeklyLimit: dto.blockOnWeeklyLimit }),
      ...(dto.requireRoleValidation !== undefined && { requireRoleValidation: dto.requireRoleValidation }),
      ...(dto.oneSchedulePerDay !== undefined && { oneSchedulePerDay: dto.oneSchedulePerDay }),
      ...(dto.notifyLeadersOnSwap !== undefined && { notifyLeadersOnSwap: dto.notifyLeadersOnSwap }),
      ...(dto.swapRequiresApproval !== undefined && { swapRequiresApproval: dto.swapRequiresApproval }),
    };
    const before = await this.tenantSettings(tenantId);
    await this.prisma.scaleSettings.upsert({
      where: { tenantId },
      create: { tenantId, ...data },
      update: data,
    });
    const after = await this.tenantSettings(tenantId);
    await this.audit.record({
      tenantId,
      actor: { id: actorId },
      module: 'schedules',
      entityType: 'ScaleSettings',
      entityId: tenantId,
      action: 'UPDATE',
      before,
      after,
    });
    return after;
  }

  async updateMinistry(tenantId: string, actorId: string, ministryId: string, dto: MinistrySettingsDto) {
    const ministry = await this.prisma.ministry.findFirst({ where: { id: ministryId, tenantId }, select: { id: true } });
    if (!ministry) notFound('Ministério');
    const data: Record<string, unknown> = {};
    for (const k of OVERRIDABLE) {
      if (dto[k] !== undefined) data[k] = dto[k];
    }
    await this.prisma.scaleMinistrySettings.upsert({
      where: { tenantId_ministryId: { tenantId, ministryId } },
      create: { tenantId, ministryId, ...data },
      update: data,
    });
    await this.audit.record({
      tenantId,
      actor: { id: actorId },
      module: 'schedules',
      entityType: 'ScaleMinistrySettings',
      entityId: ministryId,
      action: 'UPDATE',
      after: data,
    });
    return this.overview(tenantId);
  }
}
