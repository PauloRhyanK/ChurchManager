/** Correlaciona a cobrança do Asaas com o pedido de fotos (`externalReference`). */
const PREFIX = 'cm|media-photo|v1';

export function buildMediaPhotoExternalReference(tenantSlug: string, orderId: string): string {
  return `${PREFIX}|${tenantSlug}|${orderId}`;
}

export const isMediaPhotoExternalReference = (ref: unknown): boolean => typeof ref === 'string' && ref.startsWith(`${PREFIX}|`);
