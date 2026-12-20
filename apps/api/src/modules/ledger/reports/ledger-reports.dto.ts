import { IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { IsDay } from '../core/dto/day.validator';

export type ReportBasis = 'cash' | 'competence';

/** Filtros comuns dos relatórios. Sem `from`/`to`, o período padrão é decidido por cada relatório. */
export class ReportQueryDto {
  @IsOptional() @IsDay() from?: string;
  @IsOptional() @IsDay() to?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() accountId?: string;
  @IsOptional() @IsUUID() costCenterId?: string;
  /** `cash` = pago (data e valor do pagamento); `competence` = competência e valor nominal. */
  @IsOptional() @IsEnum(['cash', 'competence']) basis?: ReportBasis;
  /** Receita ou despesa, nos relatórios que separam (categoria, fornecedor, centro de custo). */
  @IsOptional() @IsEnum(['INCOME', 'EXPENSE']) kind?: 'INCOME' | 'EXPENSE';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}
