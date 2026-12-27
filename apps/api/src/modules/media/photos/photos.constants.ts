import { MB } from '../upload/media-file-types';

export const ALBUM_MAX_PHOTOS = 3000;
export const ALBUM_UPLOAD_MAX_BYTES = 64 * MB;
/** Extensões canônicas de `MEDIA_FILE_TYPES` (JPEG, PNG e WebP). */
export const ALBUM_UPLOAD_EXTENSIONS = ['jpg', 'png', 'webp'];
/**
 * A URL do envio simples vale 1 hora. Depois disso, um arquivo ainda em `UPLOADING` é de uma aba
 * fechada no meio: não conta como "enviando" (a limpeza de 24 horas o apaga).
 */
export const ALBUM_UPLOAD_LIVE_MS = 60 * 60 * 1000;
export const ALBUM_BATCH_MAX = 200;
/** Prazo das transações que trancam o álbum: com o padrão do Prisma, um disco lento as derruba (P2028). */
export const ALBUM_TX = { maxWait: 10_000, timeout: 20_000 };

export const ALBUMS_PAGE_SIZE = 24;
export const ALBUM_PHOTOS_PAGE_SIZE = 100;
export const ALBUM_PHOTOS_PAGE_MAX = 200;

export const ALBUM_SOURCES_MAX_DAYS = 62;
export const ALBUM_SOURCES_PAST_DAYS = 14;
export const ALBUM_SOURCES_FUTURE_DAYS = 7;

export const OFFER_DAYS = { min: 7, max: 365, default: 60 } as const;
export const WATERMARK_OPACITY = { min: 10, max: 60, default: 30 } as const;

/** Fotos apagadas por rodada do encerramento (até 200 objetos). */
export const CLOSE_ALBUM_BLOCK = 50;
export const CLOSE_ALBUM_WAIT_MS = 60_000;
export const ALBUM_ROUTINE_MINUTES = 30;

export const JOB_REWATERMARK = 'REWATERMARK';
export const JOB_CLOSE_ALBUM = 'CLOSE_ALBUM';

export const ROOT_COLLECTION_NAME = 'Fotos do culto';
