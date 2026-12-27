/**
 * Apoio dos specs da aprovação. Só teste: nada aqui é registrado no `MediaModule`. É o quadro em memória da
 * etapa 3 (`tasks/testing.ts`) com os serviços desta etapa por cima. Nada de dado real.
 */
import type { PrivateStorageService } from '../../../storage/private-storage.service';
import type { MediaAssetRow } from '../../assets/media-asset.dto';
import type { MediaAssetsService } from '../../assets/media-assets.service';
import { type Model, newRow, type Row } from '../../settings/testing';
import { ana, coord, TENANT_A, taskWorld } from '../../tasks/testing';
import type { WorldOptions } from '../../settings/testing';
import { MediaCollectionsService } from '../../library/media-collections.service';
import { ApprovalAccessService } from '../approval-access.service';
import { ApprovalLibraryService } from '../approval-library.service';
import { ApprovalLinksService } from '../approval-links.service';
import { ApprovalNotifierService } from '../approval-notifier.service';
import { AssetEraser } from '../asset-eraser';
import { DeliverableViewService } from '../deliverable.view';
import { DeliverablesService } from '../deliverables.service';

export const SLUG = 'igreja-exemplo';
export const team = { ...ana, tenantSlug: SLUG };
export const coordination = { ...coord, tenantSlug: SLUG };

export function approvalWorld(opts: WorldOptions = {}) {
  const w = taskWorld(opts);
  w.rows.tenant.find((t) => t.id === TENANT_A)!.slug = SLUG;
  w.rows.adminUser.find((u) => u.id === coord.userId)!.name = 'Coordenadora Exemplo';

  const deletedKeys: string[] = [];
  const storage = {
    isConfigured: () => true,
    getStableSignedUrl: async (key: string) => `https://r2.exemplo/${key}`,
    getSignedUrl: async (key: string) => `https://r2.exemplo/${key}`,
    getDownloadUrl: async (key: string) => `https://r2.exemplo/${key}?download`,
    deletePrivateObject: async (key: string) => void deletedKeys.push(key),
  } as unknown as PrivateStorageService;
  const assets = {
    toDtoMany: async (rows: MediaAssetRow[]) =>
      rows.map((a) => ({
        id: a.id,
        title: a.title,
        contentType: a.contentType,
        status: a.status,
        urls: { thumb: a.thumbKey ? `https://r2.exemplo/${a.thumbKey}` : null, web: null },
      })),
  } as unknown as MediaAssetsService;

  const access = new ApprovalAccessService(w.prisma, w.requests);
  const approvalLinks = new ApprovalLinksService(w.prisma, w.crypto, w.links);
  const view = new DeliverableViewService(w.prisma, storage, assets, access, approvalLinks);
  const eraser = new AssetEraser(w.prisma, storage);
  const deliverables = new DeliverablesService(w.prisma, access, view, w.history, eraser);

  const approvalNotifier = new ApprovalNotifierService(w.prisma, w.mailer, w.links, approvalLinks, w.workflow);
  const library = new ApprovalLibraryService(w.prisma, new MediaCollectionsService(w.prisma, storage, w.auditService), eraser);

  const add = (model: Model, data: Row): Row => {
    const row = newRow(model, { tenantId: TENANT_A, ...data });
    w.rows[model].push(row);
    return row;
  };
  return {
    ...w,
    storage,
    assets,
    deletedKeys,
    access,
    view,
    eraser,
    deliverables,
    approvalLinks,
    approvalNotifier,
    library,
    add,
    /** Troca a configuração de fluxo da igreja A. */
    setSettings(over: Partial<{ approvalDueDays: number; maxRoundsBeforeAlert: number; notifyEmails: string[] }>) {
      const row = w.rows.mediaWorkflowSettings.find((s) => s.tenantId === TENANT_A);
      if (row) Object.assign(row, over);
      else add('mediaWorkflowSettings', over);
    },
    /** Arquivo enviado por uma demanda: fora do acervo, com o lote = a demanda. */
    file(id: string, taskId: string, over: Row = {}): Row {
      return add('mediaAsset', {
        id,
        kind: 'PHOTO',
        status: 'ACTIVE',
        source: 'TASK',
        inLibrary: false,
        title: id,
        originalName: `${id}.png`,
        contentType: 'image/png',
        sizeBytes: BigInt(1024),
        storageKey: `original/${id}`,
        webKey: `web/${id}`,
        thumbKey: `thumb/${id}`,
        uploadBatchId: taskId,
        collection: null,
        tags: [],
        ...over,
      });
    },
  };
}

export type ApprovalWorld = ReturnType<typeof approvalWorld>;
