import { Transform, Type } from 'class-transformer';
import { IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { PageQueryDto } from '../../../../common/pagination';
import { IsDay } from '../../core/dto/day.validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export const AGENDA_TABS = ['payable', 'receivable', 'overdue', 'paid'] as const;
export type AgendaTab = (typeof AGENDA_TABS)[number];

export class AgendaQueryDto {
  @IsEnum(AGENDA_TABS) tab!: AgendaTab;
  @IsOptional() @IsDay() from?: string;
  @IsOptional() @IsDay() to?: string;
  @IsOptional() @IsUUID() accountId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsUUID() costCenterId?: string;
  @IsOptional() @IsUUID() contactId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(120) q?: string;
}

export class RejectEntryDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255) reason!: string;
}

export class PeriodYearQueryDto {
  @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year!: number;
}

export class PeriodHistoryQueryDto extends PageQueryDto {
  @IsOptional() @IsUUID() accountId?: string;
}

export class ClosePeriodDto {
  @IsUUID() accountId!: string;
  @IsInt() @Min(2000) @Max(2100) year!: number;
  @IsInt() @Min(1) @Max(12) month!: number;
}

export class ReopenPeriodDto extends ClosePeriodDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255) reason!: string;
}
