import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

/** `opacity` de 0 a 100. */
export type MediaWatermarkOptions = { text: string; opacity: number; logoKey?: string | null };

const DEFAULT_OPACITY = 30;

/**
 * Opções da marca d'água por igreja. A etapa que tem configuração própria define o
 * provedor; sem ele vale o nome da igreja com 30% de opacidade.
 */
@Injectable()
export class MediaWatermarkRegistry {
  private provider: ((tenantId: string) => Promise<MediaWatermarkOptions>) | null = null;

  constructor(private readonly prisma: PrismaService) {}

  setProvider(fn: (tenantId: string) => Promise<MediaWatermarkOptions>): void {
    if (this.provider) throw new Error('O provedor da marca d\'água já foi definido.');
    this.provider = fn;
  }

  async resolve(tenantId: string): Promise<MediaWatermarkOptions> {
    if (this.provider) return this.provider(tenantId);
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
    return { text: tenant?.name ?? '', opacity: DEFAULT_OPACITY };
  }
}
