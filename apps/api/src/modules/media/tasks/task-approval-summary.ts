import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';

export type TaskCardApproval = {
  thumbUrl: string | null;
  approval: { version: number; stepOrder: number; stepCount: number; roundsAlert: boolean } | null;
};

/** O que a aprovação acrescenta à demanda. Vazio até a etapa 4, que preenche os dois métodos. */
@Injectable()
export class TaskApprovalSummary {
  /** Miniatura e etapa atual por demanda; demanda sem versão fica fora do mapa. */
  async forCards(_tenantId: string, _taskIds: string[]): Promise<Map<string, TaskCardApproval>> {
    return new Map();
  }

  /** Versões da demanda para o cartão aberto. */
  async deliverablesFor(_tenantId: string, _taskId: string, _viewer: AuthUser): Promise<unknown[]> {
    return [];
  }
}
