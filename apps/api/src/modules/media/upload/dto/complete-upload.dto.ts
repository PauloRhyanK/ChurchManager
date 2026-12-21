import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class UploadPartDto {
  @IsInt()
  @Min(1)
  @Max(10000)
  number!: number;

  @IsString()
  @MaxLength(64)
  etag!: string;
}

/** Corpo de `POST uploads/:assetId/complete`. Sem `parts`, a API consulta as partes no R2. */
export class CompleteUploadDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10000)
  @ValidateNested({ each: true })
  @Type(() => UploadPartDto)
  parts?: UploadPartDto[];
}
