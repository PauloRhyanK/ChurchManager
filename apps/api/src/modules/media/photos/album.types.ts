import type { MediaAlbumExclusion, MediaAlbumPhoto, MediaAlbumStatus, MediaRecognitionStatus, Prisma } from '@prisma/client';
import { MEDIA_ASSET_INCLUDE, type MediaAssetDto } from '../assets/media-asset.dto';

export type AlbumAction = 'CLOSE_UPLOADS' | 'REOPEN_UPLOADS' | 'FINISH_CURATION' | 'REOPEN_CURATION' | 'PUBLISH' | 'CLOSE';

export const ALBUM_PHOTO_ACTIONS = ['HIGHLIGHT', 'UNHIGHLIGHT', 'EXCLUDE', 'RESTORE', 'DELETE'] as const;
export type AlbumPhotoAction = (typeof ALBUM_PHOTO_ACTIONS)[number];

export const ALBUM_PHOTO_VIEWS = ['all', 'offered', 'excluded', 'highlights', 'processing', 'failed', 'autoExcluded', 'withPeople', 'removalRequested'] as const;
export type AlbumPhotoView = (typeof ALBUM_PHOTO_VIEWS)[number];

export type AlbumDisplayState =
  | 'WAITING_UPLOAD'
  | 'PROCESSING'
  | 'RECEIVING'
  | 'CURATION'
  | 'READY'
  | 'RECOGNIZING'
  | 'PUBLISHED'
  | 'OVERDUE'
  | 'CLOSING'
  | 'CLOSED';

export type AlbumCounts = {
  photos: number;
  uploading: number;
  processing: number;
  failed: number;
  highlights: number;
  excluded: number;
};

/** Gravado em `MediaAlbum.closeStats` ao encerrar. */
export type AlbumCloseStats = { photos: number; highlights: number; excluded: number; deleted: number };

export type DisplayStateInput = {
  status: MediaAlbumStatus;
  counts: Pick<AlbumCounts, 'photos' | 'uploading' | 'processing'>;
  closesAt: Date | null;
  /** Fotos de álbum encerrado que o job ainda não apagou. */
  pendingDeletion: number;
  recognitionStatus?: MediaRecognitionStatus | null;
};

/** O que `toPhotoDtos` e a exclusão exigem de cada foto. */
export const PHOTO_INCLUDE = { asset: { include: MEDIA_ASSET_INCLUDE } } as const satisfies Prisma.MediaAlbumPhotoInclude;
export type PhotoWithAsset = MediaAlbumPhoto & Prisma.MediaAlbumPhotoGetPayload<{ include: typeof PHOTO_INCLUDE }>;

export type AlbumOfferCounts = { packages: number; viewed: number; released: number; removalRequests: number };

export type AlbumPermissions = {
  canUpload: boolean;
  canCurate: boolean;
  /** Tirar da oferta e devolver: vale também com o álbum publicado. */
  canExclude: boolean;
  /** Apagar fotos: com o álbum publicado, só a coordenação. */
  canDeletePhotos: boolean;
  /** Decidir pedidos de retirada, também com o álbum encerrado. */
  canSettleRemovals: boolean;
  canPublish: boolean;
  canClose: boolean;
};

export type AlbumSourceType = 'WORSHIP_SERVICE' | 'EVENT';

export interface MediaAlbumDto {
  id: string;
  title: string;
  /** `AAAA-MM-DD`. */
  date: string;
  source: { type: AlbumSourceType; id: string } | null;
  status: MediaAlbumStatus;
  displayState: AlbumDisplayState;
  coverUrl: string | null;
  counts: AlbumCounts;
  /** Só na leitura de um álbum; a lista não traz. */
  photographers?: { id: string | null; name: string; photos: number }[];
  uploadsClosedAt: string | null;
  readyAt: string | null;
  closesAt: string | null;
  closedAt: string | null;
  closeStats: AlbumCloseStats | null;
  /** `null` = o álbum nunca foi reconhecido. */
  recognition: { status: MediaRecognitionStatus; people: number; pending: number } | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  /** Sem custo: os pacotes nascem liberados. */
  freeRelease: boolean;
  /** `null` antes de publicar. */
  offer: AlbumOfferCounts | null;
  permissions: AlbumPermissions;
}

export interface MediaAlbumPhotoDto {
  id: string;
  highlight: boolean;
  excluded: boolean;
  excludeReason: MediaAlbumExclusion | null;
  /** Tirada da oferta pelo reconhecimento (criança em destaque). */
  autoExcluded: boolean;
  faces: number;
  /** Pessoas confirmadas na foto. */
  people: number;
  curatedBy: { id: string; name: string } | null;
  curatedAt: string | null;
  /** Pedido feito pelo site por quem aparece na foto. */
  removalRequest: { at: string; by: string | null; note: string | null } | null;
  watermarkUrl: string | null;
  asset: MediaAssetDto;
}

export interface AlbumSourceDto {
  type: AlbumSourceType;
  id: string;
  title: string;
  date: string;
  /** `HH:MM`, se houver. */
  startTime: string | null;
  albumId: string | null;
}
