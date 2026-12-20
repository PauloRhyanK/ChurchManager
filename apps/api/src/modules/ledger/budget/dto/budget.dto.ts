import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { IsDay } from '../../core/dto/day.validator';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export class ListBudgetsQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year?: number;
}

export class CreateBudgetDto {
  @IsInt() @Min(2000) @Max(2100) year!: number;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsUUID() branchId?: string | null;
  /** Copia a grade de outro orçamento. */
  @IsOptional() @IsUUID() copyFromBudgetId?: string;
}

export class UpdateBudgetDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
}

export class GridRowDto {
  @IsUUID() categoryId!: string;
  @IsOptional() @IsUUID() costCenterId?: string | null;
  @IsArray() @ArrayMinSize(12) @ArrayMaxSize(12) @IsInt({ each: true }) @Min(0, { each: true }) @Max(2_000_000_000, { each: true }) months!: number[];
}

export class PutGridDto {
  @IsArray() @ArrayMaxSize(600) @ValidateNested({ each: true }) @Type(() => GridRowDto) rows!: GridRowDto[];
}

export class ActualsQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year?: number;
}

export class TrackingQueryDto {
  @IsOptional() @IsUUID() costCenterId?: string;
}

export class RemittanceQueryDto {
  @Matches(MONTH_RE, { message: 'Mês inválido. Use AAAA-MM.' }) month!: string;
}

export class PutRemittanceConfigDto {
  @IsOptional() @IsInt() @Min(0) @Max(10_000) percentBps?: number | null;
  @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) categoryIds!: string[];
}

export class GenerateRemittanceDto {
  @Matches(MONTH_RE, { message: 'Mês inválido. Use AAAA-MM.' }) month!: string;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsUUID() accountId!: string;
  @IsOptional() @IsDay() dueDate?: string;
}
