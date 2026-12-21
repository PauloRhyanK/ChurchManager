import type {
  MediaAssetKind,
  MediaAssetSource,
  MediaAssetStatus,
  MediaAssetUsage,
  Prisma,
} from '@prisma/client';

/** O `include` do Prisma que `MediaAssetsService.toDto` exige: coleção e etiquetas. */
export const MEDIA_ASSET_INCLUDE = {
  collection: { select: { id: true, name: true } },
  tags: { select: { tag: { select: { id: true, name: true } } } },
} as const satisfies Prisma.MediaAssetInclude;

export type MediaAssetRow = Prisma.MediaAssetGetPayload<{ include: typeof MEDIA_ASSET_INCLUDE }>;

/**
 * Formato do arquivo em toda resposta da Mídia (seção 8 da especificação). Nunca leva chave de
 * storage, `tenantId` nem `multipartUploadId`; datas em ISO.
 */
export interface MediaAssetDto {
  id: string;
  kind: MediaAssetKind;
  status: MediaAssetStatus;
  usage: MediaAssetUsage;
  source: MediaAssetSource;
  title: string;
  description: string | null;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  capturedAt: string | null;
  cameraModel: string | null;
  collection: { id: string; name: string } | null;
  tags: { id: string; name: string }[];
  ministryId: string | null;
  eventId: string | null;
  worshipServiceId: string | null;
  creditName: string | null;
  /** Só para quem tem `MEDIA_ADMIN` (ou é administrador); `null` para os demais. */
  creditContact: string | null;
  uploadedBy: { id: string; name: string } | null;
  /** URLs assinadas estáveis de 1 hora; `null` sem a variante ou se a assinatura falhar. */
  urls: { thumb: string | null; web: string | null };
  processingError: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}
