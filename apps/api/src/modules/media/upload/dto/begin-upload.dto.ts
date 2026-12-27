import { MediaAssetKind } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { GB } from '../media-file-types';

/** O que todo envio informa do arquivo. O formato sai da extensão de `fileName`; `contentType` só assina o `PUT`. */
export class UploadFileDto {
  @IsString()
  @Length(1, 255)
  fileName!: string;

  @IsString()
  @MaxLength(127)
  @Matches(/^[\w.+-]+\/[\w.+-]+$/, { message: 'contentType deve ter o formato tipo/subtipo.' })
  contentType!: string;

  @IsInt()
  @Min(1)
  @Max(5 * GB)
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

/** Corpo de `POST uploads`. */
export class BeginUploadDto extends UploadFileDto {
  @IsOptional()
  @IsEnum(MediaAssetKind)
  kind?: MediaAssetKind;

  @IsOptional()
  @IsUUID()
  collectionId?: string | null;
}
