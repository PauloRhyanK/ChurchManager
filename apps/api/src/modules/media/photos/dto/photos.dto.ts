import { applyDecorators } from '@nestjs/common';
import { MediaAlbumExclusion, MediaAlbumStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { PageQueryDto } from '../../../../common/pagination';
import { ALBUM_TITLE_MAX } from '../album-rules';
import { ALBUM_PHOTO_ACTIONS, ALBUM_PHOTO_VIEWS, type AlbumPhotoAction, type AlbumPhotoView } from '../album.types';
import {
  ALBUM_BATCH_MAX,
  ALBUM_PHOTOS_PAGE_MAX,
  ALBUM_PHOTOS_PAGE_SIZE,
  ALBUMS_PAGE_SIZE,
  ALBUM_UPLOAD_MAX_BYTES,
  OFFER_DAYS,
  WATERMARK_OPACITY,
} from '../photos.constants';

/** Pode faltar, mas não pode vir `null` (a coluna não aceita nulo). */
const Optional = () => ValidateIf((_, value: unknown) => value !== undefined);
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
const toStringList = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  const out = (Array.isArray(value) ? value : String(value).split(',')).map((v) => String(v).trim()).filter(Boolean);
  return out.length ? out : undefined;
};
const Day = () => Matches(/^\d{4}-\d{2}-\d{2}$/, { message: '$property deve estar no formato AAAA-MM-DD' });
const Title = () => applyDecorators(Transform(trim), IsString(), IsNotEmpty({ message: 'Informe o título.' }), MaxLength(ALBUM_TITLE_MAX));

// ---------- álbum ----------

/** Exatamente uma das formas: `worshipServiceId`, ou `eventId`, ou `title` com `date`. */
export class CreateAlbumDto {
  @Optional()
  @IsUUID()
  worshipServiceId?: string;

  @Optional()
  @IsUUID()
  eventId?: string;

  @Optional()
  @Title()
  title?: string;

  @Optional()
  @Day()
  date?: string;
}

export class UpdateAlbumDto {
  @Optional()
  @Title()
  title?: string;

  @Optional()
  @Day()
  date?: string;

  /** `null` volta à capa automática. */
  @IsOptional()
  @IsUUID()
  coverPhotoId?: string | null;
}

export class ListAlbumsQueryDto extends PageQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  override limit: number = ALBUMS_PAGE_SIZE;

  @IsOptional()
  @Transform(toStringList)
  @IsEnum(MediaAlbumStatus, { each: true })
  status?: MediaAlbumStatus[];

  @IsOptional()
  @Day()
  from?: string;

  @IsOptional()
  @Day()
  to?: string;
}

export class AlbumSourcesQueryDto {
  @IsOptional()
  @Day()
  from?: string;

  @IsOptional()
  @Day()
  to?: string;
}

/** Encerrar não tem volta: o corpo precisa dizer que sim. */
export class CloseAlbumDto {
  @Equals(true, { message: 'Confirme o encerramento.' })
  confirm!: true;
}

// ---------- envio ----------

/** O corpo de `POST uploads`, sem `kind` e sem `collectionId`: a foto do álbum nasce fora do acervo. */
export class AlbumUploadDto {
  @IsString()
  @Length(1, 255)
  fileName!: string;

  @IsString()
  @MaxLength(127)
  @Matches(/^[\w.+-]+\/[\w.+-]+$/, { message: 'contentType deve ter o formato tipo/subtipo.' })
  contentType!: string;

  @IsInt()
  @Min(1)
  @Max(ALBUM_UPLOAD_MAX_BYTES, { message: 'A foto excede o limite de 64 MB.' })
  sizeBytes!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100000)
  width?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100000)
  height?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  durationSeconds?: number | null;
}

// ---------- fotos ----------

/** Não estende `PageQueryDto`, que trava o limite em 100. */
export class AlbumPhotosQueryDto {
  @IsOptional()
  @IsIn(ALBUM_PHOTO_VIEWS)
  view?: AlbumPhotoView;

  @IsOptional()
  @IsUUID()
  uploadedById?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(ALBUM_PHOTOS_PAGE_MAX)
  limit?: number = ALBUM_PHOTOS_PAGE_SIZE;
}

export class PhotosBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ALBUM_BATCH_MAX, { message: `Até ${ALBUM_BATCH_MAX} fotos por vez.` })
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  ids!: string[];

  @IsIn(ALBUM_PHOTO_ACTIONS)
  action!: AlbumPhotoAction;

  /** Obrigatório em `EXCLUDE`. */
  @Optional()
  @IsEnum(MediaAlbumExclusion)
  reason?: MediaAlbumExclusion;
}

// ---------- configurações ----------

export class PreviewWatermarkDto {
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(60)
  watermarkText?: string | null;

  @IsOptional()
  @IsUUID()
  watermarkAssetId?: string | null;

  @IsInt()
  @Min(WATERMARK_OPACITY.min)
  @Max(WATERMARK_OPACITY.max)
  watermarkOpacity!: number;
}

export class PutPhotoSettingsDto extends PreviewWatermarkDto {
  @IsInt()
  @Min(OFFER_DAYS.min)
  @Max(OFFER_DAYS.max)
  offerDays!: number;

  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value) ? value.map((v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : v)) : value,
  )
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique({ message: 'Há e-mail repetido.' })
  @IsEmail({}, { each: true, message: 'Há e-mail inválido.' })
  notifyEmails!: string[];

  /** Para onde vai o valor, mostrado a quem contribui. Vazio = texto padrão. */
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(120)
  contributionText?: string | null;

  @IsInt()
  @Min(1)
  @Max(30)
  lastDaysNotice!: number;
}
