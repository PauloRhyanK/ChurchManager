import type { MediaAssetKind, MediaAssetSource } from '@prisma/client';
import type { MediaFileGroup } from './media-file-types';

/** Tipo do job que gera miniatura, web e (com `watermark`) a prévia de um arquivo recém-enviado. */
export const MEDIA_JOB_PROCESS_ASSET = 'PROCESS_ASSET';

/**
 * Limites próprios de quem chama. `accept` são extensões canônicas de `MEDIA_FILE_TYPES`
 * (ausente = todas); `maxBytes` só reduz o teto do grupo.
 */
export type MediaUploadLimits = {
  accept?: string[];
  maxBytes?: Partial<Record<MediaFileGroup, number>>;
};

/**
 * Quem envia e para onde. `uploadedBy` é `null` em rota pública; `watermark: true` manda o
 * `PROCESS_ASSET` gerar a prévia com marca d'água.
 */
export type MediaUploadContext = {
  tenantId: string;
  source: MediaAssetSource;
  inLibrary: boolean;
  uploadedBy: { id: string; name: string } | null;
  creditName?: string | null;
  creditContact?: string | null;
  collectionId?: string | null;
  uploadLinkId?: string | null;
  uploadBatchId?: string | null;
  limits?: MediaUploadLimits;
  watermark?: boolean;
  /**
   * Envio simples com o tamanho preso na URL: `begin` assina o `PUT` com `content-length` igual a
   * `sizeBytes`, e o R2 recusa corpo de outro tamanho. Para rota pública (briefing, link de envio):
   * `complete` também troca a chave do arquivo, para a URL não alcançar o que já foi conferido.
   * Não vale para o envio em partes; ausente, a URL não prende o tamanho.
   */
  exactSize?: boolean;
};

export type MediaUploadFileInput = {
  fileName: string;
  contentType: string;
  sizeBytes: number;
  kind?: MediaAssetKind;
  width?: number | null;
  height?: number | null;
  durationSeconds?: number | null;
};

export type MediaUploadBegin =
  | { assetId: string; mode: 'single'; uploadUrl: string; expiresAt: string }
  | { assetId: string; mode: 'multipart'; partSizeBytes: number; partCount: number; expiresAt: string };

export type MediaUploadPart = { number: number; etag: string };

export type MediaUploadParts = { urls: { number: number; url: string }[]; uploaded: MediaUploadPart[] };
