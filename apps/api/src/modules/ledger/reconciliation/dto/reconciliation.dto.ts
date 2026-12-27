import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { LedgerPaymentMethod } from '@prisma/client';
import { IsEnum } from 'class-validator';
import { IsDay } from '../../core/dto/day.validator';

export class CsvLineDto {
  @IsDay() postedAt!: string;
  /** Positivo = crédito, negativo = débito. */
  @IsInt() @Min(-2_000_000_000) @Max(2_000_000_000) amountCents!: number;
  @IsOptional() @IsString() @MaxLength(255) memo?: string | null;
}

export class ImportCsvDto {
  @IsUUID() accountId!: string;
  @IsString() @MaxLength(255) fileName!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => CsvLineDto) lines!: CsvLineDto[];
}

export class WorkspaceQueryDto {
  @IsUUID() accountId!: string;
  @IsOptional() @IsDay() from?: string;
  @IsOptional() @IsDay() to?: string;
}

export class MatchLineDto {
  @IsUUID() entryId!: string;
}

export class MatchPairDto {
  @IsUUID() lineId!: string;
  @IsUUID() entryId!: string;
}

export class AcceptSuggestionsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => MatchPairDto) matches!: MatchPairDto[];
}

export class CreateFromLineDto {
  @IsUUID() categoryId!: string;
  @IsOptional() @IsString() @MaxLength(255) description?: string;
  @IsOptional() @IsUUID() costCenterId?: string | null;
  @IsOptional() @IsUUID() contactId?: string | null;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
  @IsOptional() @IsEnum(LedgerPaymentMethod) paymentMethod?: LedgerPaymentMethod;
}
