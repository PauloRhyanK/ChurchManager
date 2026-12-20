import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { LedgerPaymentMethod } from '@prisma/client';
import { PageQueryDto } from '../../../../common/pagination';
import { IsDay } from '../../core/dto/day.validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
const emptyToUndef = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value);

/** Lançamento rápido de dízimo/oferta. */
export class CreateQuickTitheDto {
  @IsOptional() @IsUUID() memberId?: string | null;
  @IsUUID() categoryId!: string;
  @IsInt() @Min(1) @Max(999_999_999) amountCents!: number;
  @IsEnum(LedgerPaymentMethod) paymentMethod!: LedgerPaymentMethod;
  @IsDay() date!: string;
  @IsUUID() accountId!: string;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) notes?: string | null;
}

export class ListQuickTithesQueryDto {
  @IsOptional() @IsDay() date?: string;
}

export class UndoQuickTitheDto {
  @IsOptional() @Transform(emptyToUndef) @IsString() @MaxLength(255) reason?: string;
}

/** Filtros de contribuintes e informes. */
export class ListContributorsQueryDto extends PageQueryDto {
  @IsOptional() @IsDay() from?: string;
  @IsOptional() @IsDay() to?: string;
  @IsOptional() @IsUUID() branchId?: string;
}

export class StatementQueryDto {
  @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year!: number;
}

export class BatchStatementsQueryDto {
  @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year!: number;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @Transform(emptyToUndef) @IsString() @MaxLength(120) q?: string;
  /** Lista de ids separados por vírgula. */
  @IsOptional() @Transform(emptyToUndef) @IsString() @MaxLength(12_000) memberIds?: string;
  @IsOptional() @IsDay() from?: string;
  @IsOptional() @IsDay() to?: string;
}

export class ContributionsQueryDto extends PageQueryDto {}

/* ───────── Contagem de culto ───────── */

export class CreateCashCountDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255) title!: string;
  @IsDateString() occurredAt!: string;
  @IsOptional() @IsUUID() worshipServiceId?: string | null;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsUUID() accountId!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(1000) notes?: string | null;
}

export class UpdateCashCountDto {
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255) title?: string;
  @IsOptional() @IsDateString() occurredAt?: string;
  @IsOptional() @IsUUID() worshipServiceId?: string | null;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @IsUUID() accountId?: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(1000) notes?: string | null;
}

export class CashCountLineDto {
  @IsUUID() categoryId!: string;
  @IsEnum(LedgerPaymentMethod) paymentMethod!: LedgerPaymentMethod;
  @IsInt() @Min(1) @Max(999_999_999) amountCents!: number;
  @IsOptional() @IsUUID() memberId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(32) envelopeNumber?: string | null;
  @IsOptional() @IsUUID() costCenterId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(255) note?: string | null;
}

export class PutCashCountLinesDto {
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => CashCountLineDto) lines!: CashCountLineDto[];
}

export class ConferCashCountDto {
  @IsInt() @Min(0) @Max(2_000_000_000) conferredTotalCents!: number;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(255) differenceReason?: string | null;
}

export class CancelCashCountDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255) reason!: string;
}

export class ListCashCountsQueryDto extends PageQueryDto {
  @IsOptional() @IsEnum(['DRAFT', 'COUNTED', 'CONFERRED', 'POSTED', 'CANCELED']) status?: 'DRAFT' | 'COUNTED' | 'CONFERRED' | 'POSTED' | 'CANCELED';
  @IsOptional() @IsDay() from?: string;
  @IsOptional() @IsDay() to?: string;
}

export class WorshipServicesQueryDto {
  @IsOptional() @IsDay() from?: string;
  @IsOptional() @IsDay() to?: string;
}
