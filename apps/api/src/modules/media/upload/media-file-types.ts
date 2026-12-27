import { MediaAssetKind } from '@prisma/client';

export const MB = 1024 * 1024;
export const GB = 1024 * MB;

export const MEDIA_SINGLE_UPLOAD_MAX_BYTES = 64 * MB;
export const MEDIA_PART_SIZE_BYTES = 16 * MB;
export const MEDIA_SNIFF_BYTES = 4096;
export const MEDIA_WRONG_TYPE_MESSAGE = 'Arquivo não é do tipo informado.';
export const MEDIA_HEIC_MESSAGE = 'Envie em JPEG.';

export type MediaFileGroup = 'IMAGE' | 'VECTOR' | 'VIDEO' | 'AUDIO' | 'DOCUMENT' | 'WORK';

export type MediaSniff =
  | 'jpeg'
  | 'png'
  | 'webp'
  | 'svg'
  | 'isobmff'
  | 'webm'
  | 'mp3'
  | 'wav'
  | 'pdf'
  | 'postscript'
  | 'psd'
  | 'zip'
  | 'text';

export type MediaFileType = {
  ext: string;
  aliases?: string[];
  group: MediaFileGroup;
  contentType: string;
  maxBytes: number;
  kind: MediaAssetKind;
  sniff: MediaSniff[];
};

const OOXML = 'application/vnd.openxmlformats-officedocument';

export const MEDIA_FILE_TYPES: readonly MediaFileType[] = [
  { ext: 'jpg', aliases: ['jpeg'], group: 'IMAGE', contentType: 'image/jpeg', maxBytes: 64 * MB, kind: 'PHOTO', sniff: ['jpeg'] },
  { ext: 'png', group: 'IMAGE', contentType: 'image/png', maxBytes: 64 * MB, kind: 'PHOTO', sniff: ['png'] },
  { ext: 'webp', group: 'IMAGE', contentType: 'image/webp', maxBytes: 64 * MB, kind: 'PHOTO', sniff: ['webp'] },
  { ext: 'svg', group: 'VECTOR', contentType: 'image/svg+xml', maxBytes: 5 * MB, kind: 'DOCUMENT', sniff: ['svg'] },
  { ext: 'mp4', group: 'VIDEO', contentType: 'video/mp4', maxBytes: 5 * GB, kind: 'VIDEO', sniff: ['isobmff'] },
  { ext: 'mov', group: 'VIDEO', contentType: 'video/quicktime', maxBytes: 5 * GB, kind: 'VIDEO', sniff: ['isobmff'] },
  { ext: 'webm', group: 'VIDEO', contentType: 'video/webm', maxBytes: 5 * GB, kind: 'VIDEO', sniff: ['webm'] },
  { ext: 'mp3', group: 'AUDIO', contentType: 'audio/mpeg', maxBytes: 200 * MB, kind: 'AUDIO', sniff: ['mp3'] },
  { ext: 'wav', group: 'AUDIO', contentType: 'audio/wav', maxBytes: 200 * MB, kind: 'AUDIO', sniff: ['wav'] },
  { ext: 'm4a', group: 'AUDIO', contentType: 'audio/mp4', maxBytes: 200 * MB, kind: 'AUDIO', sniff: ['isobmff'] },
  { ext: 'pdf', group: 'DOCUMENT', contentType: 'application/pdf', maxBytes: 100 * MB, kind: 'DOCUMENT', sniff: ['pdf'] },
  { ext: 'psd', group: 'WORK', contentType: 'image/vnd.adobe.photoshop', maxBytes: 500 * MB, kind: 'DOCUMENT', sniff: ['psd'] },
  { ext: 'ai', group: 'WORK', contentType: 'application/postscript', maxBytes: 500 * MB, kind: 'DOCUMENT', sniff: ['pdf', 'postscript'] },
  { ext: 'zip', group: 'WORK', contentType: 'application/zip', maxBytes: 500 * MB, kind: 'DOCUMENT', sniff: ['zip'] },
  { ext: 'docx', group: 'WORK', contentType: `${OOXML}.wordprocessingml.document`, maxBytes: 500 * MB, kind: 'DOCUMENT', sniff: ['zip'] },
  { ext: 'pptx', group: 'WORK', contentType: `${OOXML}.presentationml.presentation`, maxBytes: 500 * MB, kind: 'DOCUMENT', sniff: ['zip'] },
  { ext: 'xlsx', group: 'WORK', contentType: `${OOXML}.spreadsheetml.sheet`, maxBytes: 500 * MB, kind: 'DOCUMENT', sniff: ['zip'] },
  { ext: 'txt', group: 'WORK', contentType: 'text/plain', maxBytes: 500 * MB, kind: 'DOCUMENT', sniff: ['text'] },
  { ext: 'srt', group: 'WORK', contentType: 'application/x-subrip', maxBytes: 500 * MB, kind: 'DOCUMENT', sniff: ['text'] },
];

/** Acha o formato só pela extensão do nome (sem olhar o tipo declarado). */
export function findMediaFileType(fileName: string): MediaFileType | null {
  const dot = fileName.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = fileName.slice(dot + 1).toLowerCase();
  if (!ext) return null;
  return MEDIA_FILE_TYPES.find((t) => t.ext === ext || t.aliases?.includes(ext)) ?? null;
}

function startsWith(head: Buffer, bytes: number[], offset = 0): boolean {
  if (head.length < offset + bytes.length) return false;
  return bytes.every((b, i) => head[offset + i] === b);
}

function ascii(head: Buffer, start: number, end: number): string {
  return head.subarray(start, end).toString('latin1');
}

function hasNoNullByte(head: Buffer): boolean {
  return !head.includes(0x00);
}

/** Identifica o formato pelos primeiros bytes. */
export function sniffMediaFile(head: Buffer): MediaSniff | null {
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (ascii(head, 0, 4) === 'RIFF') {
    const tag = ascii(head, 8, 12);
    if (tag === 'WEBP') return 'webp';
    if (tag === 'WAVE') return 'wav';
  }
  if (['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(ascii(head, 4, 8))) return 'isobmff';
  if (startsWith(head, [0x1a, 0x45, 0xdf, 0xa3])) return 'webm';
  if (ascii(head, 0, 5) === '%PDF-') return 'pdf';
  if (ascii(head, 0, 4) === '%!PS') return 'postscript';
  if (ascii(head, 0, 4) === '8BPS') return 'psd';
  if (startsWith(head, [0x50, 0x4b, 0x03, 0x04]) || startsWith(head, [0x50, 0x4b, 0x05, 0x06])) return 'zip';
  if (ascii(head, 0, 3) === 'ID3') return 'mp3';
  if (head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return 'mp3';
  if (hasNoNullByte(head)) {
    let text = head.toString('utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    text = text.trim();
    if (text.startsWith('<') && text.includes('<svg')) return 'svg';
    return 'text';
  }
  return null;
}

export function matchesMediaFileType(type: MediaFileType, head: Buffer): boolean {
  // Texto puro pode, por acaso, casar com uma assinatura anterior (ex.: "The free…").
  if (type.sniff.includes('text') && hasNoNullByte(head)) return true;
  const found = sniffMediaFile(head);
  return found !== null && type.sniff.includes(found);
}
