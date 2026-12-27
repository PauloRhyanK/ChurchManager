import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { ApprovalSummaryService, type TaskCardApproval } from '../approvals/approval-summary.service';
import type { DeliverableDto } from '../approvals/deliverable.view';

export type { TaskCardApproval };

/** O que a aprovação acrescenta à demanda, no quadro e no cartão aberto. */
@Injectable()
export class TaskApprovalSummary {
  constructor(private readonly approvals: ApprovalSummaryService) {}

  /** Miniatura e etapa atual por demanda. */
  forCards(tenantId: string, taskIds: string[]): Promise<Map<string, TaskCardApproval>> {
    return this.approvals.forCards(tenantId, taskIds);
  }

  /** Versões da demanda para o cartão aberto. */
  deliverablesFor(tenantId: string, taskId: string, viewer: AuthUser): Promise<DeliverableDto[]> {
    return this.approvals.forTask(tenantId, taskId, viewer);
  }
}
