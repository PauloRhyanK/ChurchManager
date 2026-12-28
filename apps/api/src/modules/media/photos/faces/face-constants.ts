/** Números e textos fixos do reconhecimento. Os provisórios só mudam aqui, depois da prova. */

/** A partir daqui a ligação nasce confirmada. Provisório: a prova define. */
export const MATCH_AUTO_SIMILARITY = 97;
/** Abaixo daqui nada é gravado. Provisório: a prova define. */
export const MATCH_MIN_SIMILARITY = 85;

export const ADULT_AGE = 18;
/** Maior rosto com idade estimada abaixo daqui tira a foto da oferta (criança, no ECA). */
export const CHILD_AGE = 12;

/** Provisório: a prova define. */
export const MAX_FACES_PER_PHOTO = 20;

/** Lado maior da foto de referência. Provisório: a prova define. */
export const REFERENCE_MAX_PX = 1280;
export const REFERENCE_JPEG_QUALITY = 90;
/** Provisório: a prova define (a escala do motor ainda não foi medida). */
export const REFERENCE_MIN_SHARPNESS = 40;
/** Provisório: a prova define. */
export const REFERENCE_MIN_BRIGHTNESS = 40;
export const REFERENCE_URL_SECONDS = 300;
/** Chave: `tenants/<igreja>/media/face-ref/<uuid>.jpg`. */
export const FACE_REF_FOLDER = 'media/face-ref';

/** A cota de São Paulo é 5 por segundo. */
export const ENGINE_CALLS_PER_SECOND = 4;
/** O mesmo que `MEDIA_JOB_MAX_ATTEMPTS` do worker. */
export const FACE_JOB_ATTEMPTS = 3;

export const SYSTEM_CURATOR_NAME = 'Automático';
export const ENGINE_OFF_MESSAGE = 'Reconhecimento desligado.';

export const JOB_INDEX_PHOTO_FACES = 'INDEX_PHOTO_FACES';
export const JOB_MATCH_MEMBER_ALBUM = 'MATCH_MEMBER_ALBUM';
export const JOB_UNINDEX_PHOTOS = 'UNINDEX_PHOTOS';
export const JOB_PURGE_ALBUM_FACES = 'PURGE_ALBUM_FACES';
/** Apaga a foto de referência que não virou cadastro. */
export const JOB_DROP_FACE_REF = 'DROP_FACE_REF';
/** Folga para o cadastro em curso terminar antes de a limpeza rodar. */
export const FACE_REF_DROP_AFTER_MS = 60 * 60 * 1000;

/** Rodada sem nenhum avanço por este tempo e sem job na fila é dada como parada. */
export const RECOGNITION_STALL_MS = 30 * 60 * 1000;
export const FACES_ROUTINE_MINUTES = 30;
export const FACES_ORPHANS_MINUTES = 24 * 60;
