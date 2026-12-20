import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ImportBatchDto {
  @IsIn(['CREATE_ONLY', 'CREATE_UPDATE'])
  mode!: 'CREATE_ONLY' | 'CREATE_UPDATE';

  /** Número da linha da planilha da primeira linha do lote (1 = primeira linha de dados). */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  startRow!: number;

  /** Cada linha: chave do campo (ou `custom.<chave>`) → texto da célula. */
  /** O valor cru evita a conversão implícita, que esvaziaria cada objeto. */
  @Transform(({ obj }: { obj: { rows?: unknown } }) => obj.rows, { toClassOnly: true })
  @IsArray()
  @ArrayMaxSize(500)
  rows!: Record<string, unknown>[];
}

export class StartImportDto {
  @IsString()
  @MaxLength(255)
  fileName!: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(20000)
  totalRows!: number;
}
