import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { MediaAlbumStatus, MediaRecognitionStatus, Prisma } from '@prisma/client';
import type { MediaAccess } from '../access/media-access';
import type { AlbumAction, AlbumDisplayState, AlbumPermissions, AlbumPhotoAction, AlbumPhotoView, DisplayStateInput } from './album.types';

/** Tamanho da coluna `media_collections.name`. */
export const COLLECTION_NAME_MAX = 120;
/** Tamanho da coluna `media_albums.title`. */
export const ALBUM_TITLE_MAX = 160;

/** Situações de onde cada ação sai e para onde vai (seção 4.3). Publicado, só encerra. */
export const ALBUM_TRANSITIONS: Record<AlbumAction, { from: MediaAlbumStatus[]; to: MediaAlbumStatus }> = {
  CLOSE_UPLOADS: { from: ['OPEN'], to: 'CURATION' },
  REOPEN_UPLOADS: { from: ['CURATION'], to: 'OPEN' },
  FINISH_CURATION: { from: ['CURATION'], to: 'READY' },
  REOPEN_CURATION: { from: ['READY'], to: 'CURATION' },
  PUBLISH: { from: ['READY'], to: 'PUBLISHED' },
  CLOSE: { from: ['OPEN', 'CURATION', 'READY', 'PUBLISHED'], to: 'CLOSED' },
};

/** Em que situações do álbum cada ação da curadoria vale. */
export const CURATION_STATUSES: Record<AlbumPhotoAction, MediaAlbumStatus[]> = {
  HIGHLIGHT: ['OPEN', 'CURATION'],
  UNHIGHLIGHT: ['OPEN', 'CURATION'],
  EXCLUDE: ['OPEN', 'CURATION', 'PUBLISHED'],
  RESTORE: ['OPEN', 'CURATION', 'PUBLISHED'],
  /** Com o álbum no ar, só a coordenação (`canDeletePhotos`). */
  DELETE: ['OPEN', 'CURATION'],
};

/** O que a coordenação ainda pode fazer com uma foto que tem pedido de retirada: a decisão não espera o álbum reabrir. */
const SETTLE_ACTIONS: AlbumPhotoAction[] = ['UNHIGHLIGHT', 'EXCLUDE', 'RESTORE', 'DELETE'];
const SETTLE_STATUSES: MediaAlbumStatus[] = ['PUBLISHED', 'CLOSED'];

const STATUS_LABEL: Record<MediaAlbumStatus, string> = {
  OPEN: 'recebendo fotos',
  CURATION: 'em curadoria',
  READY: 'pronto',
  PUBLISHED: 'publicado',
  CLOSED: 'encerrado',
};

export const notAllowedIn = (status: MediaAlbumStatus) =>
  new ConflictException(`O álbum está ${STATUS_LABEL[status]} e não aceita esta ação. Recarregue a página.`);

/** Devolve a situação de destino; fora da tabela, 409. */
export function assertAlbumTransition(action: AlbumAction, status: MediaAlbumStatus): MediaAlbumStatus {
  const { from, to } = ALBUM_TRANSITIONS[action];
  if (!from.includes(status)) throw notAllowedIn(status);
  return to;
}

export function albumDisplayState(input: DisplayStateInput, now: Date): AlbumDisplayState {
  const { status, counts, closesAt, pendingDeletion, recognitionStatus } = input;
  switch (status) {
    case 'OPEN':
      if (counts.uploading + counts.processing > 0) return 'PROCESSING';
      return counts.photos === 0 ? 'WAITING_UPLOAD' : 'RECEIVING';
    case 'READY':
      if (recognizing(recognitionStatus)) return 'RECOGNIZING';
      return closesAt && closesAt <= now ? 'OVERDUE' : 'READY';
    case 'CLOSED':
      return pendingDeletion > 0 ? 'CLOSING' : 'CLOSED';
    default:
      return status;
  }
}

/** `dd/MM` de uma coluna `@db.Date`. */
function dayMonth(date: Date): string {
  const [, m, d] = date.toISOString().slice(0, 10).split('-');
  return `${d}/${m}`;
}

/** `19:00` → `19h`; `09:30` → `9h30`. */
function spokenTime(time: string): string {
  const [h, min] = time.split(':');
  return `${Number(h)}h${min && min !== '00' ? min : ''}`;
}

/** "Culto de domingo · 14/12 · 19h". */
export function albumTitleFromService(s: { name: string; date: Date; startTime: string }): string {
  return `${s.name} · ${dayMonth(s.date)} · ${spokenTime(s.startTime)}`.slice(0, ALBUM_TITLE_MAX);
}

/** Nome da coleção do álbum no acervo: a data na frente, sem repeti-la no título. */
export function albumCollectionName(album: { title: string; date: Date }): string {
  const day = dayMonth(album.date);
  return `${day} · ${album.title.replace(` · ${day}`, '')}`.slice(0, COLLECTION_NAME_MAX);
}

const recognizing = (status?: MediaRecognitionStatus | null) => status === 'INDEXING' || status === 'MATCHING';

/** Apagar foto que já está na oferta tira de quem a recebeu: com o álbum no ar, é da coordenação. */
export const canDeletePhotos = (access: Pick<MediaAccess, 'isAdmin'>, status: MediaAlbumStatus) =>
  CURATION_STATUSES.DELETE.includes(status) || (access.isAdmin && status === 'PUBLISHED');

export const canSettleRemovals = (access: Pick<MediaAccess, 'isAdmin'>, status: MediaAlbumStatus) => access.isAdmin && SETTLE_STATUSES.includes(status);

/** `requested`: todas as fotos do lote têm pedido de retirada. */
export function assertPhotoAction(action: AlbumPhotoAction, access: Pick<MediaAccess, 'isAdmin'>, status: MediaAlbumStatus, requested: boolean): void {
  if (action === 'DELETE' ? canDeletePhotos(access, status) : CURATION_STATUSES[action].includes(status)) return;
  if (requested && SETTLE_ACTIONS.includes(action) && canSettleRemovals(access, status)) return;
  if (action === 'DELETE' && status === 'PUBLISHED') throw new ForbiddenException('Com o álbum publicado, só a coordenação apaga fotos.');
  throw notAllowedIn(status);
}

export function albumPermissions(
  access: MediaAccess,
  { status, closesAt, recognitionStatus }: { status: MediaAlbumStatus; closesAt?: Date | null; recognitionStatus?: MediaRecognitionStatus | null },
  now: Date = new Date(),
): AlbumPermissions {
  const canWrite = access.isPhotos || access.isAdmin;
  return {
    canUpload: canWrite && status === 'OPEN',
    canCurate: canWrite && CURATION_STATUSES.HIGHLIGHT.includes(status),
    canExclude: canWrite && CURATION_STATUSES.EXCLUDE.includes(status),
    canDeletePhotos: canWrite && canDeletePhotos(access, status),
    canSettleRemovals: canSettleRemovals(access, status),
    canPublish: access.isAdmin && ALBUM_TRANSITIONS.PUBLISH.from.includes(status) && !recognizing(recognitionStatus) && !!closesAt && closesAt > now,
    canClose: access.isAdmin && ALBUM_TRANSITIONS.CLOSE.from.includes(status),
  };
}

/** Filtro de cada visão da lista. `offered` é a definição de "foto na oferta". */
export function photoViewWhere(albumId: string, view: AlbumPhotoView): Prisma.MediaAlbumPhotoWhereInput {
  switch (view) {
    case 'all':
      return { albumId };
    case 'offered':
      return { albumId, excluded: false, asset: { status: 'ACTIVE' } };
    case 'excluded':
      return { albumId, excluded: true };
    case 'highlights':
      return { albumId, highlight: true };
    case 'processing':
      return { albumId, asset: { status: 'PROCESSING' } };
    case 'failed':
      return { albumId, asset: { status: 'FAILED' } };
    case 'autoExcluded':
      return { albumId, autoExcluded: true };
    case 'withPeople':
      return { albumId, personMatches: { some: { status: 'CONFIRMED' } } };
    case 'removalRequested':
      return { albumId, removalRequestedAt: { not: null } };
  }
}

/** O que o encerramento apaga: tudo o que não é destaque nem foi entregue num pacote. */
export function closeDeletablePhotosWhere(albumId: string): Prisma.MediaAlbumPhotoWhereInput {
  return { albumId, highlight: false, packageItems: { none: { package: { status: 'RELEASED' } } } };
}

/** Hora em que a foto foi tirada (sem data, no fim), nome do arquivo e, no empate, o id. */
export const ALBUM_PHOTO_ORDER: Prisma.MediaAlbumPhotoOrderByWithRelationInput[] = [
  { asset: { capturedAt: { sort: 'asc', nulls: 'last' } } },
  { asset: { originalName: 'asc' } },
  { id: 'asc' },
];
