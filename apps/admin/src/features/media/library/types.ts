/** Espelho do contrato do acervo (`apps/api/src/modules/media/library`). */
import type { MediaAssetKind, MediaAssetSource, MediaAssetUsage } from "../types";

/** Situações que aparecem no acervo; `UPLOADING` e `PROCESSING` ficam com o componente de envio. */
export type LibraryStatus = "ACTIVE" | "IN_REVIEW" | "REJECTED" | "FAILED";
export type LibrarySort = "captured" | "created" | "title";
export type LibrarySortDir = "asc" | "desc";

/**
 * Filtros de `GET /assets` (espec. 4.1), com o mesmo nome da API e da URL. Ausente = padrão da API
 * (situação `ACTIVE`, com as subcoleções, sem os arquivados).
 */
export interface LibraryFilters {
  q?: string;
  kind?: MediaAssetKind[];
  status?: LibraryStatus[];
  usage?: MediaAssetUsage[];
  /** Id da coleção, ou `none` para "sem coleção". */
  collectionId?: string;
  /** Só aparece quando `false` (o padrão da API é `true`). */
  includeChildren?: boolean;
  tagIds?: string[];
  ministryId?: string;
  eventId?: string;
  worshipServiceId?: string;
  source?: MediaAssetSource[];
  uploadLinkId?: string;
  uploadBatchId?: string;
  /** `AAAA-MM-DD`. */
  capturedFrom?: string;
  /** `AAAA-MM-DD`. */
  capturedTo?: string;
  uploadedById?: string;
  /** Só aparece quando `true`: mostra só os arquivados. */
  archived?: boolean;
  sort?: LibrarySort;
  dir?: LibrarySortDir;
}

export type CollectionType = "MANUAL" | "BRAND" | "TASK" | "ALBUM";

/** Nó da árvore de `GET /collections`; `assetCount` não soma as filhas. */
export interface CollectionNode {
  id: string;
  parentId: string | null;
  type: CollectionType;
  name: string;
  sortOrder: number;
  assetCount: number;
  coverUrl: string | null;
}

/** Contagens de `GET /assets/facets`, respeitando `q` e a coleção. */
export interface AssetFacets {
  kind: Record<MediaAssetKind, number>;
  usage: Record<MediaAssetUsage, number>;
  status: Record<LibraryStatus, number>;
  archived: number;
}

/** Item de `GET /tags`. */
export interface TagItem {
  id: string;
  name: string;
  assetCount: number;
}

/** Valores do formulário do arquivo (texto vazio = limpar; `undefined` = campo fora da tela). */
export interface AssetFormValues {
  title?: string;
  description?: string;
  kind?: MediaAssetKind;
  usage?: MediaAssetUsage;
  collectionId?: string;
  ministryId?: string;
  eventId?: string;
  creditName?: string;
  /** `AAAA-MM-DD` (dia de Brasília na API). */
  capturedAt?: string;
}

/** Corpo de `PATCH /assets/:id`: parcial, `null` limpa; `title`, `kind` e `usage` não são anuláveis. */
export type AssetPatchBody = Partial<{
  title: string;
  description: string | null;
  kind: MediaAssetKind;
  usage: MediaAssetUsage;
  collectionId: string | null;
  ministryId: string | null;
  eventId: string | null;
  worshipServiceId: string | null;
  creditName: string | null;
  capturedAt: string | null;
}>;

export type BatchAction =
  | "MOVE"
  | "ADD_TAGS"
  | "REMOVE_TAGS"
  | "SET_USAGE"
  | "SET_KIND"
  | "ARCHIVE"
  | "RESTORE"
  | "APPROVE"
  | "REJECT";

/** Corpo de `POST /assets/batch` (até 200 ids; os campos dependem da ação). */
export interface BatchBody {
  ids: string[];
  action: BatchAction;
  collectionId?: string | null;
  tagNames?: string[];
  usage?: MediaAssetUsage;
  kind?: MediaAssetKind;
  reason?: string;
}

/** Corpo de `POST /assets/:id/review`. */
export interface ReviewBody {
  decision: "APPROVE" | "REJECT";
  reason?: string;
  collectionId?: string;
  usage?: MediaAssetUsage;
  tagNames?: string[];
}

export interface CollectionCreateBody {
  name: string;
  parentId?: string | null;
}

export interface CollectionUpdateBody {
  name?: string;
  parentId?: string | null;
  coverAssetId?: string | null;
  sortOrder?: number;
}
