import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthUser } from '../../auth/auth-user';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { MediaWorkflowSettingsService } from '../settings/media-workflow-settings.service';
import { deliverableState } from './approval-rules';
import { type DeliverableDto, DeliverableViewService } from './deliverable.view';

export type TaskCardApproval = {
  thumbUrl: string | null;
  approval: { version: number; stepOrder: number; stepCount: number; roundsAlert: boolean } | null;
};

/** O que o quadro mostra da aprovação, com um número fixo de consultas para todos os cartões. */
@Injectable()
export class ApprovalSummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly workflow: MediaWorkflowSettingsService,
    private readonly view: DeliverableViewService,
  ) {}

  /** Miniatura da versão mais nova (rascunho incluso) e a etapa aberta da versão em aprovação. */
  async forCards(tenantId: string, taskIds: string[]): Promise<Map<string, TaskCardApproval>> {
    const versions = taskIds.length
      ? await this.prisma.mediaDeliverable.findMany({ where: { tenantId, taskId: { in: taskIds } }, orderBy: { version: 'desc' } })
      : [];
    const cards = new Map<string, TaskCardApproval>(taskIds.map((id) => [id, { thumbUrl: null, approval: null }]));
    if (versions.length === 0) return cards;

    const newest = taskIds.flatMap((id) => versions.find((v) => v.taskId === id) ?? []);
    const live = taskIds
      .flatMap((id) => versions.find((v) => v.taskId === id && v.sentForApprovalAt) ?? [])
      .filter((v) => deliverableState(v, false) === 'IN_APPROVAL');
    const [thumbs, steps, tasks, { maxRoundsBeforeAlert }] = await Promise.all([
      this.thumbs(tenantId, newest.map((v) => v.id)),
      this.prisma.mediaApprovalStep.findMany({
        where: { tenantId, deliverableId: { in: live.map((v) => v.id) } },
        select: { deliverableId: true, stepOrder: true, status: true },
      }),
      this.prisma.mediaTask.findMany({ where: { tenantId, id: { in: taskIds } }, select: { id: true, approvalRound: true } }),
      this.workflow.get(tenantId),
    ]);
    const roundOf = new Map(tasks.map((t) => [t.id, t.approvalRound]));
    for (const v of newest) cards.get(v.taskId)!.thumbUrl = thumbs.get(v.id) ?? null;
    for (const v of live) {
      const own = steps.filter((s) => s.deliverableId === v.id);
      const open = own.find((s) => s.status === 'OPEN');
      if (!open) continue;
      cards.get(v.taskId)!.approval = {
        version: v.version,
        stepOrder: open.stepOrder,
        stepCount: own.length,
        roundsAlert: (roundOf.get(v.taskId) ?? 0) >= maxRoundsBeforeAlert,
      };
    }
    return cards;
  }

  /** As versões para o cartão aberto; quem chama já conferiu que a pessoa vê a demanda. */
  async forTask(tenantId: string, taskId: string, viewer: AuthUser): Promise<DeliverableDto[]> {
    const task = await this.prisma.mediaTask.findFirst({ where: { id: taskId, tenantId } });
    return task ? this.view.many(task, viewer) : [];
  }

  /** Miniatura do primeiro arquivo de cada versão. */
  private async thumbs(tenantId: string, versionIds: string[]): Promise<Map<string, string>> {
    const files = await this.prisma.mediaDeliverableFile.findMany({
      where: { tenantId, deliverableId: { in: versionIds } },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { deliverableId: true, assetId: true },
    });
    const first = versionIds.flatMap((id) => files.find((f) => f.deliverableId === id) ?? []);
    const assets = await this.prisma.mediaAsset.findMany({
      where: { tenantId, id: { in: first.map((f) => f.assetId) } },
      select: { id: true, thumbKey: true },
    });
    const signed = await Promise.all(
      first.map(async (f): Promise<[string, string][]> => {
        const key = assets.find((a) => a.id === f.assetId)?.thumbKey;
        const url = key ? await this.storage.getStableSignedUrl(key).catch(() => null) : null;
        return url ? [[f.deliverableId, url]] : [];
      }),
    );
    return new Map(signed.flat());
  }
}
