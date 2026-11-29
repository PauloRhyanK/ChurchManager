import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { RequiredText, StrictBoolean } from '../../church/dto/field-decorators';
import { MAX_PART_NAME, MAX_ROW_TEXT, PART_KINDS, PartKind } from '../worship-document';
import { MAX_RAW_LYRICS } from './song.dto';

const emptyToNull = ({ value }: { value: unknown }) => {
  if (value === null || value === undefined) return value;
  const s = String(value).trim();
  return s === '' ? null : s;
};

export class PonteLyricsPartDto {
  @IsIn(PART_KINDS, { message: 'tipo de parte inválido' })
  kind!: PartKind;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_PART_NAME)
  name?: string;

  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(MAX_ROW_TEXT, { each: true })
  lines!: string[];
}

/** A letra: texto corrido (o servidor acha as partes) OU as partes já separadas, na ordem cantada. */
export class PonteLyricsDto {
  @IsOptional()
  @IsString()
  @MaxLength(MAX_RAW_LYRICS)
  text?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(80)
  @ValidateNested({ each: true })
  @Type(() => PonteLyricsPartDto)
  parts?: PonteLyricsPartDto[];
}

export class PonteCreateSongDto extends PonteLyricsDto {
  @RequiredText()
  @MaxLength(255)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  @Transform(emptyToNull)
  artist?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Transform(emptyToNull)
  holyricsId?: string | null;
}

export class PonteUpdateSongDto extends PonteLyricsDto {
  @RequiredText({ partial: true })
  @MaxLength(255)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  @Transform(emptyToNull)
  artist?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Transform(emptyToNull)
  holyricsId?: string | null;

  /** A música já tem tempos marcados: trocar a letra apaga os tempos. Só com true. */
  @IsOptional()
  @StrictBoolean()
  confirmed?: boolean;
}

export class PonteSongsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}
