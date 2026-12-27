import { Injectable, Logger } from '@nestjs/common';
import type { MediaApprovalStep, MediaDeliverable, MediaTask } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { type EmailMessage, Mailer } from '../../mail/mailer';
import { MediaLinksService } from '../requests/request-links';
import { MediaWorkflowSettingsService } from '../settings/media-workflow-settings.service';
import { ApprovalLinksService } from './approval-links.service';
import {
  buildApprovedEmail,
  buildChangesRequestedEmail,
  buildExternalStepEmail,
  buildPanelStepEmail,
  buildReminderEmail,
  buildRoundsAlertEmail,
  buildStalledEmail,
  type Piece,
} from './approval.emails';

/** A versão, a demanda e a igreja de um aviso. `url` = a versão no painel. */
type Context = {
  version: MediaDeliverable;
  task: MediaTask;
  tenant: { name: string; slug: string };
  url: string;
  piece: (to: string) => Piece;
};

/**
 * Avisos por e-mail da aprovação. Chamado só depois de a transação gravar. Nenhum método rejeita: a falha
 * vai para o log e a resposta continua valendo. Destinatário sem e-mail não recebe aviso.
 */
@Injectable()
export class ApprovalNotifierService {
  private readonly logger = new Logger(ApprovalNotifierService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: Mailer,
    private readonly panel: MediaLinksService,
    private readonly links: ApprovalLinksService,
    private readonly workflow: MediaWorkflowSettingsService,
  ) {}

  /** Etapa aberta → quem aprova. */
  stepOpened(stepId: string): Promise<void> {
    return this.deliver(`etapa ${stepId} aberta`, async () => {
      const { step, ctx } = await this.step(stepId);
      const dueAt = step.dueAt ?? new Date();
      const url = this.approverUrl(step, ctx);
      return unique(await this.approverEmails(step, ctx)).map((to) =>
        step.approverType === 'REQUESTER'
          ? buildExternalStepEmail({ ...ctx.piece(to), approverName: step.approverName, url, dueAt })
          : buildPanelStepEmail({ ...ctx.piece(to), url, dueAt }),
      );
    });
  }

  /** Versão aprovada → responsável. */
  versionApproved(deliverableId: string): Promise<void> {
    return this.deliver(`versão ${deliverableId} aprovada`, async () => {
      const ctx = await this.context(deliverableId);
      const withNotes = ctx.version.finalDecision === 'APPROVED_WITH_NOTES';
      return (await this.assigneeEmails(ctx)).map((to) => buildApprovedEmail({ ...ctx.piece(to), withNotes, url: ctx.url }));
    });
  }

  /** Ajustes pedidos → responsável, com a observação e os comentários da etapa. */
  changesRequested(deliverableId: string, stepId: string): Promise<void> {
    return this.deliver(`ajustes pedidos na versão ${deliverableId}`, async () => {
      const { step, ctx } = await this.step(stepId);
      const comments = await this.prisma.mediaAnnotation.findMany({
        where: { tenantId: step.tenantId, stepId },
        orderBy: { createdAt: 'asc' },
        select: { body: true },
      });
      return (await this.assigneeEmails(ctx)).map((to) =>
        buildChangesRequestedEmail({
          ...ctx.piece(to),
          approverName: step.approverName,
          note: step.decisionNote,
          comments: comments.map((c) => c.body),
          url: ctx.url,
        }),
      );
    });
  }

  /** Prazo vencido → lembrete para quem aprova; "aprovação parada" para o responsável e a equipe. */
  overdue(stepId: string): Promise<void> {
    return this.deliver(`prazo vencido da etapa ${stepId}`, async () => {
      const { step, ctx } = await this.step(stepId);
      const dueAt = step.dueAt ?? new Date();
      const approvers = unique(await this.approverEmails(step, ctx));
      const others = unique([...approvers, ...(await this.assigneeEmails(ctx)), ...(await this.teamEmails(ctx))]);
      return [
        ...approvers.map((to) => buildReminderEmail({ ...ctx.piece(to), url: this.approverUrl(step, ctx), dueAt })),
        ...others
          .slice(approvers.length)
          .map((to) => buildStalledEmail({ ...ctx.piece(to), approverName: step.approverName, dueAt, url: ctx.url })),
      ];
    });
  }

  /** Muitas rodadas → equipe. */
  roundsAlert(taskId: string): Promise<void> {
    return this.deliver(`muitas rodadas na demanda ${taskId}`, async () => {
      const newest = await this.prisma.mediaDeliverable.findFirst({
        where: { taskId, sentForApprovalAt: { not: null } },
        orderBy: { version: 'desc' },
        select: { id: true },
      });
      if (!newest) return [];
      const ctx = await this.context(newest.id);
      const round = ctx.task.approvalRound;
      return unique(await this.teamEmails(ctx)).map((to) => buildRoundsAlertEmail({ ...ctx.piece(to), round, url: ctx.url }));
    });
  }

  private async step(id: string): Promise<{ step: MediaApprovalStep; ctx: Context }> {
    const step = await this.prisma.mediaApprovalStep.findFirst({ where: { id } });
    if (!step) throw new Error('etapa não encontrada');
    return { step, ctx: await this.context(step.deliverableId) };
  }

  private async context(deliverableId: string): Promise<Context> {
    const version = await this.prisma.mediaDeliverable.findFirst({ where: { id: deliverableId } });
    const task = version && (await this.prisma.mediaTask.findFirst({ where: { id: version.taskId, tenantId: version.tenantId } }));
    const tenant =
      task && (await this.prisma.tenant.findUnique({ where: { id: task.tenantId }, select: { name: true, slug: true } }));
    if (!version || !task || !tenant) throw new Error('versão, demanda ou igreja não encontrada');
    return {
      version,
      task,
      tenant,
      url: this.panel.panelVersionUrl(task.id, version.id),
      piece: (to) => ({ to, churchName: tenant.name, taskNumber: task.number, taskTitle: task.title, version: version.version }),
    };
  }

  /** O externo abre pelo link dele; os outros, pelo painel. */
  private approverUrl(step: MediaApprovalStep, ctx: Context): string {
    return step.approverType === 'REQUESTER' && step.tokenEnc ? this.links.urlOf(ctx.tenant.slug, step.tokenEnc) : ctx.url;
  }

  private async approverEmails(step: MediaApprovalStep, ctx: Context): Promise<string[]> {
    if (step.approverType === 'COORDINATION') return this.teamEmails(ctx);
    if (step.approverType === 'USER') return this.userEmails(ctx, step.approverUserId);
    return step.approverEmail ? [step.approverEmail] : [];
  }

  private assigneeEmails(ctx: Context): Promise<string[]> {
    return this.userEmails(ctx, ctx.task.assigneeId);
  }

  private async teamEmails(ctx: Context): Promise<string[]> {
    return (await this.workflow.get(ctx.task.tenantId)).notifyEmails;
  }

  /** O endereço atual do usuário; conta suspensa não recebe. */
  private async userEmails(ctx: Context, id: string | null): Promise<string[]> {
    if (!id) return [];
    const where = { id, tenantId: ctx.task.tenantId, status: 'ACTIVE' as const };
    const user = await this.prisma.adminUser.findFirst({ where, select: { email: true } });
    return user ? [user.email] : [];
  }

  private async deliver(what: string, build: () => Promise<EmailMessage[]>): Promise<void> {
    let messages: EmailMessage[];
    try {
      messages = await build();
    } catch (error) {
      this.logger.warn(`Falha ao preparar o aviso de ${what}: ${error}`);
      return;
    }
    for (const message of messages) {
      try {
        await this.mailer.send(message);
      } catch (error) {
        this.logger.warn(`Falha ao enviar o aviso de ${what}: ${error}`);
      }
    }
  }
}

/** Endereço repetido sai uma vez só; vale o primeiro. */
function unique(emails: string[]): string[] {
  const key = (e: string) => e.trim().toLowerCase();
  return emails.filter((email, i) => emails.findIndex((other) => key(other) === key(email)) === i);
}
