import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { OptionalDate } from '../dto/dto-helpers';

/** Campos de texto do multipart de cadastro; as fotos vêm em `samples`. */
export class EnrollFaceDto {
  @IsString()
  @MaxLength(64)
  modelName!: string;

  @IsString()
  @MaxLength(32)
  modelVersion!: string;

  /** JSON: lista de vetores (um por foto, na mesma ordem de `samples`). */
  @IsString()
  @MaxLength(400000)
  embeddings!: string;

  /** JSON opcional: lista de notas de qualidade de 0 a 1, uma por foto. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  qualities?: string;
}

/** Consentimento de biometria com termo assinado opcional (campo `file`). */
export class FaceConsentDto {
  @IsIn(['IN_PERSON', 'DOCUMENT'])
  method!: 'IN_PERSON' | 'DOCUMENT';

  @OptionalDate()
  grantedAt?: string | null;
}

export class IdentifyFaceDto {
  @IsArray()
  @ArrayMinSize(64)
  @ArrayMaxSize(2048)
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false }, { each: true })
  embedding!: number[];

  /** Limiar de similaridade de cosseno (0 a 1). Sem valor: `FACE_MATCH_THRESHOLD` ou 0,6. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === '' || value === null ? undefined : value))
  @IsNumber()
  @Min(0)
  @Max(1)
  threshold?: number;
}
