import { IsString, MaxLength, MinLength } from 'class-validator';

export class CifraSearchQueryDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  q!: string;
}

export class CifraParseDto {
  @IsString()
  @MinLength(1)
  @MaxLength(20000)
  text!: string;
}
