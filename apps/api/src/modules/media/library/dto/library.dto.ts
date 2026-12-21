import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Length, Min, MaxLength } from 'class-validator';
import { cleanTagName, MAX_TAG_NAME } from '../tag-names';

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
