import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { MediaApprovalStep, MediaDeliverable, MediaTask } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthUser } from '../../auth/auth-user';
import { mediaAccess } from '../access/media-access';
import { MediaRequestsService } from '../requests/media-requests.service';
import { canTouchTask } from '../tasks/task-access';
import { type DeliverableState, deliverableState } from './approval-rules';

/** Quem está olhando: `isAdmin` = coordenação; `canTouch` = pode mexer na demanda. */
export type Viewer = { userId: string; isAdmin: boolean; canTouch: boolean };

/** Uma etapa com tudo o que decide o que se pode fazer nela. */
export type StepContext = {
  step: MediaApprovalStep;
  /** Todas as da versão, na ordem. */
  steps: MediaApprovalStep[];
  version: MediaDeliverable;
  task: MediaTask;
  state: DeliverableState;
};

/** Quem vê e quem mexe nas versões de uma demanda. */
@Injectable()
export class ApprovalAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly requests: MediaRequestsService,
  ) {}

  /**
   * A demanda, para quem pode. Vê: a regra do quadro ou ser o usuário indicado numa etapa (D6); quem não vê
   * recebe 404. Mexe: a regra do quadro; quem só vê recebe 403.
   */
  async loadTask(user: AuthUser, taskId: string, need: 'see' | 'touch'): Promise<MediaTask> {
    const task = await this.prisma.mediaTask.findFirst({ where: { id: taskId, tenantId: user.tenantId } });
    if (task && this.viewerOf(user, task).canTouch) return task;
    if (!task || !(await this.isApprover(user, taskId))) throw new NotFoundException('Demanda não encontrada.');
    if (need === 'touch') throw new ForbiddenException('Só o responsável ou a equipe de mídia mexe nas versões.');
    return task;
  }

  viewerOf(user: AuthUser, task: { assigneeId: string | null }): Viewer {
    const access = mediaAccess(user);
    return { userId: user.userId, isAdmin: access.isAdmin, canTouch: canTouchTask(access, user.userId, task) };
  }

  /** A etapa com a versão e a demanda. `tenantId` é obrigatório no painel; pelo link, o token já provou a igreja. */
  async stepContext(stepId: string, tenantId?: string): Promise<StepContext> {
    const step = await this.prisma.mediaApprovalStep.findFirst({ where: { id: stepId, ...(tenantId ? { tenantId } : {}) } });
    if (!step) throw new NotFoundException('Etapa não encontrada.');
    const scope = { tenantId: step.tenantId };
    const version = await this.prisma.mediaDeliverable.findFirst({ where: { ...scope, id: step.deliverableId } });
    const task = version && (await this.prisma.mediaTask.findFirst({ where: { ...scope, id: version.taskId } }));
    if (!version || !task) throw new NotFoundException('Etapa não encontrada.');
    const [steps, state] = await Promise.all([
      this.prisma.mediaApprovalStep.findMany({ where: { ...scope, deliverableId: version.id }, orderBy: { stepOrder: 'asc' } }),
      this.stateOf(version),
    ]);
    return { step, steps, version, task, state };
  }

  async stateOf(version: MediaDeliverable): Promise<DeliverableState> {
    const sent = await this.prisma.mediaDeliverable.aggregate({
      where: { tenantId: version.tenantId, taskId: version.taskId, sentForApprovalAt: { not: null } },
      _max: { version: true },
    });
    return deliverableState(version, (sent._max.version ?? 0) > version.version);
  }

  actor(user: AuthUser): Promise<{ id: string; name: string }> {
    return this.requests.actorOf(user);
  }

  private async isApprover(user: AuthUser, taskId: string): Promise<boolean> {
    const tenantId = user.tenantId;
    const versions = await this.prisma.mediaDeliverable.findMany({ where: { tenantId, taskId }, select: { id: true } });
    const step = await this.prisma.mediaApprovalStep.findFirst({
      where: { tenantId, approverUserId: user.userId, deliverableId: { in: versions.map((v) => v.id) } },
      select: { id: true },
    });
    return step !== null;
  }
}
