import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { IsDay } from '../../ledger/core/dto/day.validator';

/** Período dos indicadores, em dias de Brasília; os limites são de `resolvePeriod`. */
export class InsightsQueryDto {
  @IsOptional()
  @IsDay()
  from?: string;

  @IsOptional()
  @IsDay()
  to?: string;

  /** Traz também os números do período anterior, do mesmo tamanho. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean({ message: '$property deve ser true ou false' })
  compare?: boolean;
}
