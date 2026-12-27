import { UnprocessableEntityException } from '@nestjs/common';
import type { MediaAssetStatus } from '@prisma/client';
import { GB, MB, MEDIA_FILE_TYPES } from '../upload/media-file-types';

/** Validade do `batchToken`: 12 horas. */
export const BATCH_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
/** Lote sem atividade por mais que isso é fechado pela rotina. */
export const IDLE_BATCH_MS = 2 * 60 * 60 * 1000;
export const LINK_IMAGE_MAX_BYTES = 64 * MB;
export const LINK_VIDEO_MAX_BYTES = 2 * GB;
export const BATCH_MAX_BYTES = 20 * GB;
/** Acima disso, os envios por link da igreja esperam a moderação andar. */
export const REVIEW_QUEUE_LIMIT = 3000;

/** Extensões canônicas de `MEDIA_FILE_TYPES` que um link aceita. */
export const LINK_IMAGE_EXTS = ['jpg', 'png', 'webp'];
export const LINK_VIDEO_EXTS = ['mp4', 'mov'];
const contentTypesOf = (exts: string[]) => MEDIA_FILE_TYPES.filter((t) => exts.includes(t.ext)).map((t) => t.contentType);
export const LINK_IMAGE_TYPES = contentTypesOf(LINK_IMAGE_EXTS);
export const LINK_VIDEO_TYPES = contentTypesOf(LINK_VIDEO_EXTS);

/** Arquivo "recebido": já saiu do envio e não falhou (D9). */
export const RECEIVED_STATUSES: MediaAssetStatus[] = ['PROCESSING', 'IN_REVIEW', 'ACTIVE', 'REJECTED'];

export type UploadLinkState = 'ACTIVE' | 'EXPIRED' | 'REVOKED';

/** Revogado e vencido ao mesmo tempo é `REVOKED` (D1). */
export function uploadLinkState(link: { expiresAt: Date | null; revokedAt: Date | null }, now: Date = new Date()): UploadLinkState {
  if (link.revokedAt) return 'REVOKED';
  if (link.expiresAt && link.expiresAt.getTime() <= now.getTime()) return 'EXPIRED';
  return 'ACTIVE';
}

/** Imagem até 64 MB; vídeo até 2 GB, só se o link aceita. O resto é recusado com 422 (D3). */
export function assertLinkAcceptsFile(link: { acceptVideo: boolean }, file: { contentType: string; sizeBytes: number }): void {
  if (LINK_IMAGE_TYPES.includes(file.contentType)) {
    if (file.sizeBytes > LINK_IMAGE_MAX_BYTES) throw new UnprocessableEntityException('A foto não pode passar de 64 MB.');
    return;
  }
  if (LINK_VIDEO_TYPES.includes(file.contentType)) {
    if (!link.acceptVideo) throw new UnprocessableEntityException('Este link não aceita vídeo.');
    if (file.sizeBytes > LINK_VIDEO_MAX_BYTES) throw new UnprocessableEntityException('O vídeo não pode passar de 2 GB.');
    return;
  }
  throw new UnprocessableEntityException(
    link.acceptVideo
      ? 'Formato não aceito. Envie foto em JPEG, PNG ou WebP, ou vídeo em MP4 ou MOV.'
      : 'Formato não aceito. Envie foto em JPEG, PNG ou WebP.',
  );
}

/** Rascunho do aceite de uso: passa pelo advogado antes de ir para produção (especificação, seção 3.2). */
export function defaultConsentText(churchName: string): string {
  return `Ao enviar, declaro que sou autor(a) destas imagens ou tenho autorização para compartilhá-las. Autorizo a ${churchName} a usá-las, sem custo, em seus canais de comunicação (site, redes sociais, telão e materiais impressos), com crédito quando possível. Posso pedir a retirada a qualquer momento pelo contato da igreja.`;
}
