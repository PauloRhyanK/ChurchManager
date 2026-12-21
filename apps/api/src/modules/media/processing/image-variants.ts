import exifr from 'exifr';
import sharp, { type Sharp } from 'sharp';

/** Teto de pixels por imagem (100 megapixels). */
export const MEDIA_MAX_PIXELS = 100_000_000;

const THUMB_SIDE = 480;
const THUMB_QUALITY = 72;
const WEB_SIDE = 1600;
const WEB_QUALITY = 82;
const WATERMARK_SIDE = 1280;
const WATERMARK_QUALITY = 75;
/** Brasília, sem horário de verão (UTC−3). */
const BRASILIA_OFFSET_HOURS = 3;
const CAMERA_MODEL_MAX = 120;

export class MediaImageTooLargeError extends Error {
  constructor() {
    super('Imagem acima do teto de pixels.');
    this.name = 'MediaImageTooLargeError';
  }
}

/** Uma imagem por vez e sem cache: o worker divide a máquina com a API. */
export function configureSharp(): void {
  sharp.cache(false);
  sharp.concurrency(1);
}

/** `AAAA:MM:DD HH:MM:SS` do EXIF (sem fuso), lido como horário de Brasília. Outro formato → `null`. */
export function parseExifDate(raw: unknown): Date | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(raw.replace(/\0+$/, '').trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  const local = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  // Data impossível (mês 0, 31/02, 25 h…) ou ano que o Date desloca (0–99) não volta igual.
  const same =
    local.getUTCFullYear() === y &&
    local.getUTCMonth() === mo - 1 &&
    local.getUTCDate() === d &&
    local.getUTCHours() === h &&
    local.getUTCMinutes() === mi &&
    local.getUTCSeconds() === s;
  if (!same) return null;
  return new Date(local.getTime() + BRASILIA_OFFSET_HOURS * 3_600_000);
}

function cleanModel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const model = raw.replace(/\0/g, '').trim().slice(0, CAMERA_MODEL_MAX);
  return model || null;
}

/** Largura e altura já na posição de exibição, data em que foi tirada e modelo da câmera. */
export async function readImageInfo(
  original: Buffer,
  maxPixels: number = MEDIA_MAX_PIXELS,
): Promise<{ width: number; height: number; capturedAt: Date | null; cameraModel: string | null }> {
  const meta = await sharp(original, { limitInputPixels: false, failOn: 'error' }).metadata();
  if (!meta.width || !meta.height) throw new Error('Imagem sem largura ou altura.');
  if (meta.width * meta.height > maxPixels) throw new MediaImageTooLargeError();
  const turned = meta.orientation !== undefined && meta.orientation >= 5 && meta.orientation <= 8;
  let capturedAt: Date | null = null;
  let cameraModel: string | null = null;
  try {
    const tags = await exifr.parse(original, { pick: ['DateTimeOriginal', 'Model'], reviveValues: false });
    capturedAt = parseExifDate(tags?.DateTimeOriginal);
    cameraModel = cleanModel(tags?.Model);
  } catch {
    // EXIF ilegível não impede a foto: fica sem data e sem câmera.
  }
  return {
    width: turned ? meta.height : meta.width,
    height: turned ? meta.width : meta.height,
    capturedAt,
    cameraModel,
  };
}

/** Corrige a rotação e cabe em `side` × `side` sem ampliar; o sharp descarta os dados do arquivo. */
function fitted(original: Buffer, side: number): Sharp {
  return sharp(original, { limitInputPixels: MEDIA_MAX_PIXELS, failOn: 'error' })
    .rotate()
    .resize(side, side, { fit: 'inside', withoutEnlargement: true });
}

/** Miniatura: cabe em 480 × 480, WebP q72, sem dados do arquivo. */
export async function makeThumb(original: Buffer): Promise<Buffer> {
  return fitted(original, THUMB_SIDE).webp({ quality: THUMB_QUALITY }).toBuffer();
}

/** Versão web: cabe em 1600 × 1600, JPEG q82, sem dados do arquivo. Transparência vira branco. */
export async function makeWeb(original: Buffer): Promise<Buffer> {
  return fitted(original, WEB_SIDE).flatten({ background: '#ffffff' }).jpeg({ quality: WEB_QUALITY }).toBuffer();
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Prévia com marca d'água: a versão web reduzida a 1280 × 1280 com o texto (ou o logo) repetido
 * em diagonal (−30°) por cima. `opacity` de 0 a 100. Saída JPEG q75.
 */
export async function renderWatermark(
  web: Buffer,
  opts: { text: string; opacity: number; logo?: Buffer | null },
): Promise<Buffer> {
  const { data, info } = await sharp(web, { limitInputPixels: MEDIA_MAX_PIXELS, failOn: 'error' })
    .resize(WATERMARK_SIDE, WATERMARK_SIDE, { fit: 'inside', withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const alpha = Math.min(100, Math.max(0, Number(opts.opacity) || 0)) / 100;
  const size = Math.max(14, Math.round(0.03 * Math.max(width, height)));

  let tile: string;
  let tileW: number;
  let tileH: number;
  if (opts.logo) {
    const side = Math.max(1, Math.round(0.2 * Math.max(width, height)));
    const logo = await sharp(opts.logo, { limitInputPixels: MEDIA_MAX_PIXELS, failOn: 'error' })
      .resize(side, side, { fit: 'inside' })
      .png()
      .toBuffer({ resolveWithObject: true });
    tileW = logo.info.width + 4 * size;
    tileH = Math.max(6 * size, logo.info.height + 2 * size);
    tile =
      `<image x="0" y="0" width="${logo.info.width}" height="${logo.info.height}" opacity="${alpha}" ` +
      `href="data:image/png;base64,${logo.data.toString('base64')}"/>`;
  } else {
    // Sem medida de fonte no servidor: 0,6 corpo por caractere é a média de uma sans-serif em negrito.
    const textW = Math.ceil(opts.text.length * size * 0.6);
    tileW = textW + 4 * size;
    tileH = 6 * size;
    tile =
      `<text x="0" y="${3 * size}" font-family="sans-serif" font-weight="bold" font-size="${size}" ` +
      `fill="#ffffff" fill-opacity="${alpha}">${escapeXml(opts.text)}</text>`;
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}">` +
    `<defs><pattern id="marca" patternUnits="userSpaceOnUse" width="${tileW}" height="${tileH}" patternTransform="rotate(-30)">` +
    `${tile}</pattern></defs>` +
    `<rect width="100%" height="100%" fill="url(#marca)"/></svg>`;

  return sharp(data, { raw: { width, height, channels } })
    .composite([{ input: Buffer.from(svg) }])
    .jpeg({ quality: WATERMARK_QUALITY })
    .toBuffer();
}
