import { ConflictException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import type { AuthUser } from '../../auth/auth-user';
import { PrivateStorageService } from '../../storage/private-storage.service';
import { MediaRoutineRegistry } from '../worker/media-routine.registry';
import { LibraryAssetsService } from './library-assets.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 200;
/** Origens presas a uma entrega ou a um álbum: não se apagam pelo acervo. */
const TIED_SOURCES = ['TASK', 'ALBUM'] as const;

type Erasable = {
  id: string;
  tenantId: string;
  title: string;
  originalName: string;
  sizeBytes: bigint;
  creditName: string | null;
  storageKey: string;
  thumbKey: string | null;
  webKey: string | null;
  watermarkKey: string | null;
};

@Injectable()
export class LibraryDeleteService implements OnModuleInit {
  static readonly REJECTED_RETENTION_DAYS = 30;
  private readonly logger = new Logger(LibraryDeleteService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly library: LibraryAssetsService,
    private readonly storage: PrivateStorageService,
    private readonly audit: AuditService,
    private readonly routines: MediaRoutineRegistry,
  ) {}

  onModuleInit(): void {
    this.routines.register('library-purge-rejected', 30, async () => {
      await this.purgeRejected();
    });
  }

  async deleteForever(user: AuthUser, id: string): Promise<void> {
    const row = await this.library.findInLibraryOrThrow(user.tenantId, id);
    if (!row.archivedAt && row.status !== 'REJECTED' && row.status !== 'FAILED') {
      throw new ConflictException('Arquive o arquivo antes de excluir de vez.');
    }
    if ((TIED_SOURCES as readonly string[]).includes(row.source)) {
      throw new ConflictException('O arquivo está preso a uma entrega ou a um álbum e não pode ser excluído.');
    }
    await this.erase(row, { id: user.userId }, undefined);
  }

  /** Apaga de vez os recusados há mais de 30 dias, de qualquer igreja. Devolve quantos foram apagados. */
  async purgeRejected(now: Date = new Date()): Promise<number> {
    // Sem bucket não há como apagar os objetos, e apagar só o registro deixaria lixo no storage.
    if (!this.storage.isConfigured()) return 0;
    const rows = await this.prisma.mediaAsset.findMany({
      where: {
        status: 'REJECTED',
        inLibrary: true,
        source: { notIn: [...TIED_SOURCES] },
        reviewedAt: { lt: new Date(now.getTime() - LibraryDeleteService.REJECTED_RETENTION_DAYS * DAY_MS) },
      },
      orderBy: { reviewedAt: 'asc' },
      take: BATCH,
    });
    let deleted = 0;
    for (const row of rows) {
      try {
        if (await this.erase(row, null, { reason: 'REJECTED_30_DAYS' })) deleted++;
      } catch (err) {
        this.logger.warn(`Recusado ${row.id} fica para a próxima rodada: ${(err as Error).message}`);
      }
    }
    return deleted;
  }

  /**
   * Objetos primeiro, um a um e fora de transação; depois registro e auditoria juntos. Devolve `false`
   * se o registro já tinha sumido (outra exclusão chegou antes e já auditou).
   */
  private async erase(row: Erasable, actor: { id: string } | null, meta: Record<string, unknown> | undefined): Promise<boolean> {
    for (const key of [row.storageKey, row.thumbKey, row.webKey, row.watermarkKey]) {
      if (key) await this.storage.deletePrivateObject(key);
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.mediaCollection.updateMany({
        where: { tenantId: row.tenantId, coverAssetId: row.id },
        data: { coverAssetId: null },
      });
      const { count } = await tx.mediaAsset.deleteMany({ where: { id: row.id, tenantId: row.tenantId } });
      if (count === 0) return false;
      await this.audit.record(
        {
          tenantId: row.tenantId,
          actor,
          module: 'media',
          entityType: 'MediaAsset',
          entityId: row.id,
          action: 'DELETE',
          before: {
            title: row.title,
            originalName: row.originalName,
            sizeBytes: Number(row.sizeBytes),
            creditName: row.creditName,
          },
          ...(meta ? { meta } : {}),
        },
        tx,
      );
      return true;
    });
  }
}
