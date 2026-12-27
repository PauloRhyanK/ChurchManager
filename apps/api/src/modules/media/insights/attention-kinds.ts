import type { PrismaService } from '../../../prisma/prisma.service';
import type { MediaJobsService } from '../worker/media-jobs.service';

type Sources = { prisma: PrismaService; jobs: MediaJobsService };

/** O que entra em "Precisa de atenção". As etapas 7 e 8 acrescentam as suas linhas aqui. */
export const ATTENTION_KINDS: { kind: string; count(from: Sources, tenantId: string, now: Date): Promise<number> }[] = [
  { kind: 'JOBS_FAILED', count: async ({ jobs }, tenantId) => (await jobs.summary(tenantId)).failedLast24h },
  {
    kind: 'RULES_DISABLED',
    count: ({ prisma }, tenantId) => prisma.mediaRule.count({ where: { tenantId, active: false, disabledReason: { not: null } } }),
  },
  {
    kind: 'ALBUMS_OVERDUE',
    count: ({ prisma }, tenantId, now) => prisma.mediaAlbum.count({ where: { tenantId, status: 'READY', closesAt: { lt: now } } }),
  },
];
