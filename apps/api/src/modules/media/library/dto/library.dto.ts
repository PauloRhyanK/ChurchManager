import { MediaAssetKind, MediaAssetSource, MediaAssetUsage } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { PageQueryDto } from '../../../../common/pagination';
import { cleanTagName, MAX_TAG_NAME, MAX_TAGS_PER_ASSET } from '../tag-names';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const cleanTag = ({ value }: { value: unknown }) => (typeof value === 'string' ? cleanTagName(value) : value);

export class CreateCollectionDto {
  @Transform(trim)
  @IsString({ message: 'Informe o nome da coleção.' })
  @Length(1, 120, { message: 'O nome da coleção deve ter de 1 a 120 caracteres.' })
  name!: string;

  @IsOptional()
  @IsUUID('all', { message: 'Coleção de destino inválida.' })
  parentId?: string | null;
}

export class UpdateCollectionDto {
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'Informe o nome da coleção.' })
  @Length(1, 120, { message: 'O nome da coleção deve ter de 1 a 120 caracteres.' })
  name?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Coleção de destino inválida.' })
  parentId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Arquivo de capa inválido.' })
  coverAssetId?: string | null;

  @IsOptional()
  @IsInt({ message: 'A ordem deve ser um número inteiro.' })
  @Min(0, { message: 'A ordem não pode ser negativa.' })
  @Max(1_000_000, { message: 'A ordem pode ir até 1.000.000.' })
  sortOrder?: number;
}

export class RenameTagDto {
  @Transform(cleanTag)
  @IsString({ message: 'Informe o nome da etiqueta.' })
  @Length(1, MAX_TAG_NAME, { message: `O nome da etiqueta deve ter de 1 a ${MAX_TAG_NAME} caracteres.` })
  name!: string;
}

export class TagSearchQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(120, { message: 'A busca é longa demais.' })
  q?: string;
}

/** Situações que aparecem no acervo; `UPLOADING` e `PROCESSING` ficam com o componente de envio. */
export const LIBRARY_STATUSES = ['ACTIVE', 'IN_REVIEW', 'REJECTED', 'FAILED'] as const;
export type LibraryStatus = (typeof LIBRARY_STATUSES)[number];

/** Lista por vírgula ou repetição (`kind=A,B` ou `kind=A&kind=B`); vazio vira `undefined`. */
const toStringList = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  const arr = Array.isArray(value) ? value : String(value).split(',');
  const out = arr.map((v) => String(v).trim()).filter(Boolean);
  return out.length ? out : undefined;
};

/**
 * Com `enableImplicitConversion`, `Boolean('false')` já é `true` quando o `@Transform` roda:
 * lê a string crua em `obj[key]`.
 */
const rawBool =
  (fallback: boolean) =>
  ({ obj, key }: { obj: Record<string, unknown>; key: string }) => {
    const raw = obj[key];
    if (raw === undefined || raw === null || raw === '') return fallback;
    if (raw === true || raw === 'true' || raw === '1') return true;
    if (raw === false || raw === 'false' || raw === '0') return false;
    return raw;
  };

const emptyToUndefined = ({ value }: { value: unknown }) => (value === '' ? undefined : value);

const UUID_OR_NONE = /^(none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class FacetsQueryDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsString()
  @MaxLength(120, { message: 'A busca é longa demais.' })
  q?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @Matches(UUID_OR_NONE, { message: 'Coleção inválida.' })
  collectionId?: string;

  @Transform(rawBool(true))
  @IsBoolean({ message: 'includeChildren deve ser true ou false.' })
  includeChildren: boolean = true;
}

export class ListAssetsQueryDto extends PageQueryDto {
  limit: number = 60;

  @IsOptional()
  @Transform(toStringList)
  @IsEnum(MediaAssetKind, { each: true, message: 'Tipo de arquivo inválido.' })
  kind?: MediaAssetKind[];

  @IsOptional()
  @Transform(toStringList)
  @IsIn(LIBRARY_STATUSES, { each: true, message: 'Situação inválida.' })
  status?: LibraryStatus[];

  @IsOptional()
  @Transform(toStringList)
  @IsEnum(MediaAssetUsage, { each: true, message: 'Uso inválido.' })
  usage?: MediaAssetUsage[];

  @IsOptional()
  @Transform(emptyToUndefined)
  @Matches(UUID_OR_NONE, { message: 'Coleção inválida.' })
  collectionId?: string;

  @Transform(rawBool(true))
  @IsBoolean({ message: 'includeChildren deve ser true ou false.' })
  includeChildren: boolean = true;

  @IsOptional()
  @Transform(toStringList)
  @ArrayMaxSize(20, { message: 'Use no máximo 20 etiquetas.' })
  @IsUUID('all', { each: true, message: 'Etiqueta inválida.' })
  tagIds?: string[];

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUUID('all', { message: 'Ministério inválido.' })
  ministryId?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUUID('all', { message: 'Evento inválido.' })
  eventId?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUUID('all', { message: 'Culto inválido.' })
  worshipServiceId?: string;

  @IsOptional()
  @Transform(toStringList)
  @IsEnum(MediaAssetSource, { each: true, message: 'Origem inválida.' })
  source?: MediaAssetSource[];

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUUID('all', { message: 'Link de envio inválido.' })
  uploadLinkId?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(64)
  uploadBatchId?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @Matches(DAY, { message: 'Use a data no formato AAAA-MM-DD.' })
  @IsISO8601({ strict: true, strictSeparator: true }, { message: 'Data inicial inválida.' })
  capturedFrom?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @Matches(DAY, { message: 'Use a data no formato AAAA-MM-DD.' })
  @IsISO8601({ strict: true, strictSeparator: true }, { message: 'Data final inválida.' })
  capturedTo?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUUID('all', { message: 'Usuário inválido.' })
  uploadedById?: string;

  @Transform(rawBool(false))
  @IsBoolean({ message: 'archived deve ser true ou false.' })
  archived: boolean = false;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(['captured', 'created', 'title'], { message: 'Ordem inválida.' })
  sort?: 'captured' | 'created' | 'title';

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(['asc', 'desc'], { message: 'Direção inválida.' })
  dir?: 'asc' | 'desc';
}

export class DownloadQueryDto {
  @IsIn(['original', 'web'], { message: 'Variante inválida.' })
  variant: 'original' | 'web' = 'original';
}

const cleanTagList = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? cleanTagName(v) : v)) : value;
const defined = (_o: unknown, v: unknown) => v !== undefined;

/** Parcial. `null` limpa só os campos que aceitam; `title`, `kind` e `usage` não são anuláveis. */
export class UpdateAssetDto {
  @ValidateIf(defined)
  @Transform(trim)
  @IsString({ message: 'Informe o título.' })
  @Length(1, 255, { message: 'O título deve ter de 1 a 255 caracteres.' })
  title?: string;

  @IsOptional()
  @IsString({ message: 'Descrição inválida.' })
  description?: string | null;

  @ValidateIf(defined)
  @IsEnum(MediaAssetKind, { message: 'Tipo de arquivo inválido.' })
  kind?: MediaAssetKind;

  @ValidateIf(defined)
  @IsEnum(MediaAssetUsage, { message: 'Uso inválido.' })
  usage?: MediaAssetUsage;

  @IsOptional()
  @IsUUID('all', { message: 'Coleção inválida.' })
  collectionId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Ministério inválido.' })
  ministryId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Evento inválido.' })
  eventId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Culto inválido.' })
  worshipServiceId?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'Crédito inválido.' })
  @MaxLength(255, { message: 'O crédito deve ter até 255 caracteres.' })
  creditName?: string | null;

  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'Data de captura inválida.' })
  capturedAt?: string | null;
}

export class SetTagsDto {
  @Transform(cleanTagList)
  @IsArray({ message: 'Informe a lista de etiquetas.' })
  @ArrayMaxSize(MAX_TAGS_PER_ASSET, { message: `Use no máximo ${MAX_TAGS_PER_ASSET} etiquetas.` })
  @IsString({ each: true, message: 'Etiqueta inválida.' })
  names!: string[];
}

export class ReviewAssetDto {
  @IsIn(['APPROVE', 'REJECT'], { message: 'Decisão inválida.' })
  decision!: 'APPROVE' | 'REJECT';

  @ValidateIf((o: ReviewAssetDto) => o.decision === 'REJECT')
  @Transform(trim)
  @IsString({ message: 'Informe o motivo da recusa.' })
  @Length(1, 255, { message: 'O motivo deve ter de 1 a 255 caracteres.' })
  reason?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Coleção inválida.' })
  collectionId?: string;

  @IsOptional()
  @IsEnum(MediaAssetUsage, { message: 'Uso inválido.' })
  usage?: MediaAssetUsage;

  @IsOptional()
  @Transform(cleanTagList)
  @IsArray()
  @ArrayMaxSize(MAX_TAGS_PER_ASSET, { message: `Use no máximo ${MAX_TAGS_PER_ASSET} etiquetas.` })
  @IsString({ each: true, message: 'Etiqueta inválida.' })
  tagNames?: string[];
}

export const BATCH_ACTIONS = [
  'MOVE',
  'ADD_TAGS',
  'REMOVE_TAGS',
  'SET_USAGE',
  'SET_KIND',
  'ARCHIVE',
  'RESTORE',
  'APPROVE',
  'REJECT',
] as const;
export type BatchAction = (typeof BATCH_ACTIONS)[number];

/** Os campos de cada ação são conferidos no service (400 se faltar o da ação). */
export class BatchAssetsDto {
  @IsArray({ message: 'Informe os arquivos.' })
  @ArrayMinSize(1, { message: 'Selecione ao menos um arquivo.' })
  @ArrayMaxSize(200, { message: 'Selecione no máximo 200 arquivos.' })
  @ArrayUnique({ message: 'Há arquivos repetidos na seleção.' })
  @IsUUID('all', { each: true, message: 'Arquivo inválido.' })
  ids!: string[];

  @IsIn(BATCH_ACTIONS, { message: 'Ação inválida.' })
  action!: BatchAction;

  @IsOptional()
  @IsUUID('all', { message: 'Coleção inválida.' })
  collectionId?: string | null;

  @IsOptional()
  @Transform(cleanTagList)
  @IsArray()
  @ArrayMaxSize(MAX_TAGS_PER_ASSET, { message: `Use no máximo ${MAX_TAGS_PER_ASSET} etiquetas.` })
  @IsString({ each: true, message: 'Etiqueta inválida.' })
  tagNames?: string[];

  @IsOptional()
  @IsEnum(MediaAssetUsage, { message: 'Uso inválido.' })
  usage?: MediaAssetUsage;

  @IsOptional()
  @IsEnum(MediaAssetKind, { message: 'Tipo de arquivo inválido.' })
  kind?: MediaAssetKind;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'Motivo inválido.' })
  @Length(1, 255, { message: 'O motivo deve ter de 1 a 255 caracteres.' })
  reason?: string;
}
