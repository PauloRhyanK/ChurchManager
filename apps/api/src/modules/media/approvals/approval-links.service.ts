import { GoneException, Injectable, NotFoundException } from '@nestjs/common';
import type { MediaApprovalStep } from '@prisma/client';
import { CryptoService } from '../../../common/crypto.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { generateAccessToken } from '../../access/access-token.util';
import { MediaLinksService, whatsappUrl } from '../requests/request-links';
import { hashTrackingToken } from '../requests/request-tokens';
import { linkAccess } from './approval-rules';

/** SHA-256 em hex: no banco fica o hash, para buscar, e o token cifrado, para remontar o link. */
export const hashApprovalToken = (token: string): string => hashTrackingToken(token);

/** O link do aprovador externo: um token por etapa. */
@Injectable()
export class ApprovalLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly links: MediaLinksService,
  ) {}

  issue(): { token: string; tokenHash: string; tokenEnc: string } {
    const token = generateAccessToken();
    return { token, tokenHash: hashApprovalToken(token), tokenEnc: this.crypto.encrypt(token) };
  }

  urlOf(tenantSlug: string, tokenEnc: string): string {
    return this.links.approvalUrl(tenantSlug, this.crypto.decrypt(tokenEnc));
  }

  /** Conversa do WhatsApp com a mensagem pronta; sem telefone, `null`. */
  whatsappOf(phone: string | null, url: string, piece: { taskTitle: string; version: number }): string | null {
    if (!phone) return null;
    return whatsappUrl(phone, `Olá! "${piece.taskTitle}" (versão ${piece.version}) está pronta para você aprovar: ${url}`);
  }

  /** Desconhecido, malformado ou de outra igreja é 404, sem distinção; fora do prazo de leitura, 410. */
  async findByToken(
    tenantId: string,
    token: string,
    now: Date = new Date(),
  ): Promise<{ step: MediaApprovalStep; access: 'OPEN' | 'READ_ONLY' }> {
    const step = await this.prisma.mediaApprovalStep.findFirst({ where: { tokenHash: hashApprovalToken(token), tenantId } });
    if (!step) throw new NotFoundException('Link não encontrado.');
    const access = linkAccess(step, now);
    if (access === 'GONE') throw new GoneException('Este link não está mais disponível.');
    return { step, access };
  }

  /**
   * Endereços para o solicitante aprovar pelo acompanhamento do pedido, por demanda. Se o briefing indicou outro
   * aprovador, nenhum: o link é só dele.
   */
  async trackingApprovalUrls(
    tenant: { id: string; slug: string },
    request: { approverName: string | null },
    taskIds: string[],
  ): Promise<Map<string, string>> {
    if (request.approverName?.trim() || taskIds.length === 0) return new Map();
    const tenantId = tenant.id;
    const tasks = await this.prisma.mediaTask.findMany({
      where: { tenantId, id: { in: taskIds }, status: 'IN_APPROVAL' },
      select: { id: true },
    });
    const versions = await this.prisma.mediaDeliverable.findMany({
      where: { tenantId, taskId: { in: tasks.map((t) => t.id) }, sentForApprovalAt: { not: null }, finalDecision: null, withdrawnAt: null },
      select: { id: true, taskId: true },
    });
    const steps = await this.prisma.mediaApprovalStep.findMany({
      where: { tenantId, deliverableId: { in: versions.map((v) => v.id) }, approverType: 'REQUESTER', status: 'OPEN' },
      select: { deliverableId: true, tokenEnc: true },
    });
    const taskOf = new Map(versions.map((v) => [v.id, v.taskId]));
    return new Map(
      steps.flatMap((s): [string, string][] => {
        const taskId = taskOf.get(s.deliverableId);
        return taskId && s.tokenEnc ? [[taskId, this.urlOf(tenant.slug, s.tokenEnc)]] : [];
      }),
    );
  }
}
