import { Injectable, Logger } from '@nestjs/common';
import { Tenant } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantCredentialsService } from '../tenants/tenant-credentials.service';
import { AsaasClient } from './asaas/asaas.client';
import {
  subscriptionEndOfDay,
  subscriptionStatusFromAsaas,
  validYmd,
} from './subscription-status';

export interface SubscriptionToRefresh {
  id: string;
  asaasSubscriptionId: string | null;
}

/**
 * Assinaturas `ACTIVE` sem fim conhecido localmente: as gravadas antes de os
 * eventos de assinatura serem tratados, ou mensais sem prazo. Consulta o Asaas,
 * grava status e fim, e diz quais continuam em vigor.
 */
@Injectable()
export class AsaasSubscriptionStatusService {
  private readonly logger = new Logger(AsaasSubscriptionStatusService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantCredentials: TenantCredentialsService,
    private readonly asaas: AsaasClient,
  ) {}

  /**
   * Devolve os ids (locais) que seguem em vigor. Na dúvida (Asaas fora, sem
   * chave, 404) a assinatura conta como em vigor, como antes.
   */
  async refreshOngoing(
    tenant: Tenant,
    subscriptions: SubscriptionToRefresh[],
    now: Date = new Date(),
  ): Promise<string[]> {
    if (!tenant.asaasApiKey) {
      return subscriptions.map((s) => s.id);
    }
    const apiKey = this.tenantCredentials.getDecryptedApiKey(tenant.asaasApiKey);
    const ongoing: string[] = [];
    for (const sub of subscriptions) {
      const asaasId = sub.asaasSubscriptionId?.trim();
      if (!asaasId) {
        ongoing.push(sub.id);
        continue;
      }
      try {
        const remote = await this.asaas.getSubscription({
          apiKey,
          subscriptionId: asaasId,
        });
        if (!remote) {
          this.logger.warn(
            `Assinatura ${asaasId} não encontrada no Asaas (tenant ${tenant.slug}); mantida como ativa`,
          );
          ongoing.push(sub.id);
          continue;
        }
        const status = subscriptionStatusFromAsaas(null, remote) ?? 'ACTIVE';
        const endYmd = validYmd(remote.endDate);
        const end = endYmd ? subscriptionEndOfDay(endYmd) : null;
        await this.prisma.financialSubscription.updateMany({
          where: { id: sub.id, tenantId: tenant.id, status: 'ACTIVE' },
          data: { status, ...(end ? { currentPeriodEnd: end } : {}) },
        });
        if (status === 'ACTIVE' && (!end || end > now)) {
          ongoing.push(sub.id);
        }
      } catch (e) {
        this.logger.warn(
          `Consulta da assinatura ${asaasId} no Asaas falhou; mantida como ativa: ${e instanceof Error ? e.message : String(e)}`,
        );
        ongoing.push(sub.id);
      }
    }
    return ongoing;
  }
}
