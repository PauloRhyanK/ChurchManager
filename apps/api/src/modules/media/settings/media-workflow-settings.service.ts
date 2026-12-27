import { Injectable } from '@nestjs/common';
import type { MediaWorkflowSettings } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { type AuditActor, AuditService } from '../../audit/audit.service';
import type { UpdateWorkflowSettingsDto } from './media-settings.dto';

/** Resposta de `GET`/`PUT settings/workflow`: os cinco campos e o link do formulário público. */
export type WorkflowSettingsView = Pick<
  MediaWorkflowSettings,
  'briefingEnabled' | 'briefingIntro' | 'notifyEmails' | 'approvalDueDays' | 'maxRoundsBeforeAlert'
> & { briefingUrl: string };

function fields(s: MediaWorkflowSettings) {
  return {
    briefingEnabled: s.briefingEnabled,
    briefingIntro: s.briefingIntro,
    notifyEmails: s.notifyEmails,
    approvalDueDays: s.approvalDueDays,
    maxRoundsBeforeAlert: s.maxRoundsBeforeAlert,
  };
}

export function toWorkflowSettingsView(s: MediaWorkflowSettings, briefingUrl: string): WorkflowSettingsView {
  return { ...fields(s), briefingUrl };
}

@Injectable()
export class MediaWorkflowSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Configuração da igreja; a primeira leitura cria a linha com os padrões do banco. */
  get(tenantId: string): Promise<MediaWorkflowSettings> {
    return this.prisma.mediaWorkflowSettings.upsert({
      where: { tenantId },
      create: { tenantId },
      update: {},
    });
  }

  /** Campo ausente não muda. */
  async update(tenantId: string, actor: AuditActor, dto: UpdateWorkflowSettingsDto): Promise<MediaWorkflowSettings> {
    const data = {
      ...(dto.briefingEnabled !== undefined ? { briefingEnabled: dto.briefingEnabled } : {}),
      ...(dto.briefingIntro !== undefined ? { briefingIntro: dto.briefingIntro } : {}),
      ...(dto.notifyEmails !== undefined ? { notifyEmails: [...dto.notifyEmails] } : {}),
      ...(dto.approvalDueDays !== undefined ? { approvalDueDays: dto.approvalDueDays } : {}),
      ...(dto.maxRoundsBeforeAlert !== undefined ? { maxRoundsBeforeAlert: dto.maxRoundsBeforeAlert } : {}),
    };
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.mediaWorkflowSettings.findUnique({ where: { tenantId } });
      const after = await tx.mediaWorkflowSettings.upsert({
        where: { tenantId },
        create: { tenantId, ...data },
        update: data,
      });
      await this.audit.record(
        {
          tenantId,
          actor,
          module: 'media',
          entityType: 'MediaWorkflowSettings',
          entityId: after.id,
          action: 'UPDATE',
          before: before ? fields(before) : null,
          after: fields(after),
        },
        tx,
      );
      return after;
    });
  }
}
