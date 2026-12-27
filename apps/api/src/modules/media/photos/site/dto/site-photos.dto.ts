import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

export class CreatePhotoOrderDto {
  /** A faixa é conferida no serviço: fora dela é 422, e não o 400 do `ValidationPipe`. */
  @IsInt()
  amountCents!: number;

  /** Só quando a ficha não tem CPF. Serve ao pagador; a ficha não é alterada. */
  @IsOptional()
  @IsString()
  @MaxLength(14)
  cpf?: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotencyKey!: string;
}

export class RemovalRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  note?: string;
}

export class DownloadDto {
  @IsUUID()
  photoId!: string;
}

/** Campos do multipart: tudo chega como texto. */
export class SiteEnrollmentDto {
  @IsIn(['true'], { message: 'É preciso aceitar o termo.' })
  accept!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(32)
  termVersion!: string;

  /** Só vale quando a ficha não tem data de nascimento. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'A data deve ser AAAA-MM-DD.' })
  @IsDateString()
  birthDate?: string;
}
