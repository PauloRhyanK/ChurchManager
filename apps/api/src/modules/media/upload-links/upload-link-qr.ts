import { toDataURL, toString } from 'qrcode';

const OPTIONS = { errorCorrectionLevel: 'M', margin: 2 } as const;

/** QR Code do endereço de envio: SVG para o cartaz e PNG de 1024 px para baixar. */
export async function renderUploadLinkQr(url: string): Promise<{ svg: string; pngDataUrl: string }> {
  const [svg, pngDataUrl] = await Promise.all([
    toString(url, { ...OPTIONS, type: 'svg' }),
    toDataURL(url, { ...OPTIONS, width: 1024 }),
  ]);
  return { svg, pngDataUrl };
}
