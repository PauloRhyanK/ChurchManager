import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MediaTask } from '@prisma/client';
import { maskEmail } from '../../../common/mask-email';
import { PrismaService } from '../../../prisma/prisma.service';
import { buildOnboardingUrl, resolveAdminWebBaseUrl } from '../../access/onboarding-url';
import { fmtDay } from '../../ledger/core/ledger-dates';
import { Mailer } from '../../mail/mailer';
import { MediaTeamService } from '../settings/media-team.service';
import { MediaWorkflowSettingsService } from '../settings/media-workflow-settings.service';
import { buildAssignedTasksEmail, buildTaskEmail, type TaskEmailKind } from './task-emails';

/**
 * Avisos por e-mail das demandas. Chamado só depois de a transação gravar. Nenhum método rejeita:
 * a falha vai para o log e a ação continua valendo.
 */
@Injectable()
export class TaskNotificationsService {
  private readonly logger = new Logger(TaskNotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: Mailer,
    private readonly config: ConfigService,
    private readonly workflow: MediaWorkflowSettingsService,
    private readonly team: MediaTeamService,
  ) {}

  /** Demanda atribuída → responsável. */
  assigned(tenantId: string, taskId: string): Promise<void> {
    return this.notify(tenantId, taskId, 'ASSIGNED');
  }

  /** Demandas criadas juntas (aceite do pedido) → um e-mail por responsável, com todas as dele. */
  async assignedTogether(tenantId: string, taskIds: string[]): Promise<void> {
    try {
      const tasks = await this.prisma.mediaTask.findMany({
        where: { tenantId, id: { in: taskIds }, assigneeId: { not: null } },
        orderBy: { number: 'asc' },
      });
      for (const assigneeId of new Set(tasks.map((t) => t.assigneeId))) {
        const own = tasks.filter((t) => t.assigneeId === assigneeId);
        await (own.length === 1 ? this.assigned(tenantId, own[0].id) : this.assignedList(tenantId, own));
      }
    } catch (error) {
      this.logger.error(`Falha ao preparar o aviso ASSIGNED das demandas do aceite (tenant ${tenantId}): ${error}`);
    }
  }

  /** Mensagem nova → responsável, menos quando foi ele quem escreveu. */
  commented(tenantId: string, taskId: string, commentId: string): Promise<void> {
    return this.notify(tenantId, taskId, 'COMMENT', commentId);
  }

  /** Prazo perto → responsável. Prazo vencido → responsável e `notifyEmails`. */
  due(tenantId: string, taskId: string, kind: 'DUE_SOON' | 'OVERDUE'): Promise<void> {
    return this.notify(tenantId, taskId, kind);
  }

  private async notify(tenantId: string, taskId: string, kind: TaskEmailKind, commentId?: string): Promise<void> {
    try {
      const task = await this.prisma.mediaTask.findFirst({ where: { id: taskId, tenantId } });
      if (!task) return;
      const comment = commentId
        ? await this.prisma.mediaTaskComment.findFirst({ where: { id: commentId, taskId, tenantId } })
        : null;
      if (kind === 'COMMENT' && (!comment || comment.authorId === task.assigneeId)) return;

      const recipients = await this.recipients(task, kind);
      if (recipients.length === 0) return;
      const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
      const message = {
        kind,
        churchName: tenant?.name ?? '',
        url: this.panelUrl(`/midia/demandas/${taskId}`),
        task: { number: task.number, title: task.title, dueDate: fmtDay(task.dueDate) },
        ...(comment ? { comment: { authorName: comment.authorName, body: comment.body } } : {}),
      };
      for (const to of recipients) {
        this.logger.log(`Aviso ${kind} da demanda ${task.number} para ${maskEmail(to)}`);
        try {
          await this.mailer.send(buildTaskEmail({ ...message, to }));
        } catch (error) {
          this.logger.error(`Falha ao enviar o aviso ${kind} da demanda ${task.number} (tenant ${tenantId}): ${error}`);
        }
      }
    } catch (error) {
      this.logger.error(`Falha ao preparar o aviso ${kind} da demanda ${taskId} (tenant ${tenantId}): ${error}`);
    }
  }

  /** `tasks` são todas do mesmo responsável. */
  private async assignedList(tenantId: string, tasks: MediaTask[]): Promise<void> {
    const numbers = tasks.map((t) => t.number).join(', ');
    try {
      const [to] = await this.recipients(tasks[0], 'ASSIGNED');
      if (!to) return;
      const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
      this.logger.log(`Aviso ASSIGNED das demandas ${numbers} para ${maskEmail(to)}`);
      await this.mailer.send(
        buildAssignedTasksEmail({
          to,
          churchName: tenant?.name ?? '',
          url: this.panelUrl('/midia/demandas?assigneeId=me'),
          tasks: tasks.map((t) => ({ number: t.number, title: t.title, dueDate: fmtDay(t.dueDate) })),
        }),
      );
    } catch (error) {
      this.logger.error(`Falha ao enviar o aviso ASSIGNED das demandas ${numbers} (tenant ${tenantId}): ${error}`);
    }
  }

  /** Responsável ainda ativo na equipe e, no atraso, `notifyEmails`; endereço repetido sai uma vez só. */
  private async recipients(task: MediaTask, kind: TaskEmailKind): Promise<string[]> {
    const emails: string[] = [];
    if (task.assigneeId && (await this.team.has(task.tenantId, task.assigneeId))) {
      const where = { id: task.assigneeId, tenantId: task.tenantId };
      const user = await this.prisma.adminUser.findFirst({ where, select: { email: true } });
      if (user) emails.push(user.email);
    }
    if (kind === 'OVERDUE') emails.push(...(await this.workflow.get(task.tenantId)).notifyEmails);
    const key = (e: string) => e.trim().toLowerCase();
    return emails.filter((email, i) => emails.findIndex((other) => key(other) === key(email)) === i);
  }

  private panelUrl(path: string): string {
    const base = resolveAdminWebBaseUrl({
      adminWebBaseUrl: this.config.get<string>('ADMIN_WEB_BASE_URL'),
      adminCorsOrigin: this.config.get<string>('ADMIN_CORS_ORIGIN'),
    });
    return buildOnboardingUrl(base, path);
  }
}
