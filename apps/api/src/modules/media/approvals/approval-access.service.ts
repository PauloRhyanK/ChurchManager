import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { MediaTask } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { AuthUser } from '../../auth/auth-user';
import { mediaAccess } from '../access/media-access';
import { MediaRequestsService } from '../requests/media-requests.service';
import { canTouchTask } from '../tasks/task-access';

/** Quem está olhando: `isAdmin` = coordenação; `canTouch` = pode mexer na demanda. */
export type Viewer = { userId: string; isAdmin: boolean; canTouch: boolean };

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
