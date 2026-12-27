import { IsInt, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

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
