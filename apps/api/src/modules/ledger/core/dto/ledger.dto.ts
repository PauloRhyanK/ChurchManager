import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  LedgerAccountKind,
  LedgerApprovalStatus,
  LedgerCategoryKind,
  LedgerCostCenterKind,
  LedgerEntryKind,
  LedgerEntrySource,
  LedgerEntryStatus,
  LedgerPaymentMethod,
  LedgerRecurrenceFrequency,
} from '@prisma/client';
import { PageQueryDto } from '../../../../common/pagination';
import { IsDay } from './day.validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;
const bool = ({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value);

/* ───────── Contas ───────── */

export class CreateAccountDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @IsEnum(LedgerAccountKind) kind!: LedgerAccountKind;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(120) bankName?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(20) agency?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(32) accountNumber?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(140) pixKey?: string | null;
  @IsInt() @Min(-999_999_999) @Max(999_999_999) openingBalanceCents!: number;
  @IsDay() openingBalanceDate!: string;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsInt() @Min(0) sortOrder?: number;
}

export class UpdateAccountDto {
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @IsOptional() @IsEnum(LedgerAccountKind) kind?: LedgerAccountKind;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(120) bankName?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(20) agency?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(32) accountNumber?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(140) pixKey?: string | null;
  @IsOptional() @IsInt() @Min(-999_999_999) @Max(999_999_999) openingBalanceCents?: number;
  @IsOptional() @IsDay() openingBalanceDate?: string;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(0) sortOrder?: number;
}

export class ListAccountsQueryDto {
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}

export class StatementQueryDto {
  @IsOptional() @IsDay() from?: string;
  @IsOptional() @IsDay() to?: string;
}

/* ───────── Plano de contas ───────── */

export class CreateCategoryDto {
  @IsEnum(LedgerCategoryKind) kind!: LedgerCategoryKind;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @IsOptional() @IsUUID() parentId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(20) code?: string | null;
  @IsOptional() @IsInt() @Min(0) sortOrder?: number;
}

export class UpdateCategoryDto {
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @IsOptional() @IsUUID() parentId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(20) code?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsInt() @Min(0) sortOrder?: number;
}

export class ListCategoriesQueryDto {
  @IsOptional() @IsEnum(LedgerCategoryKind) kind?: LedgerCategoryKind;
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}

/* ───────── Centros de custo ───────── */

export class CreateCostCenterDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(20) code?: string | null;
  @IsOptional() @IsEnum(LedgerCostCenterKind) kind?: LedgerCostCenterKind;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @IsUUID() ministryId?: string | null;
  @IsOptional() @IsUUID() eventId?: string | null;
  @IsOptional() @IsUUID() cellId?: string | null;
}

export class UpdateCostCenterDto {
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(20) code?: string | null;
  @IsOptional() @IsEnum(LedgerCostCenterKind) kind?: LedgerCostCenterKind;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @IsUUID() ministryId?: string | null;
  @IsOptional() @IsUUID() eventId?: string | null;
  @IsOptional() @IsUUID() cellId?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class ListCostCentersQueryDto {
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}

/* ───────── Fornecedores e favorecidos ───────── */

export class CreateContactDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255) name!: string;
  @IsOptional() @IsBoolean() isCompany?: boolean;
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\D/g, '') || null : value))
  @Matches(/^(\d{11}|\d{14})$/, { message: 'Documento deve ter 11 (CPF) ou 14 (CNPJ) dígitos.' })
  document?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(255) email?: string | null;
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\D/g, '') || null : value))
  @IsString() @MaxLength(20) phone?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(140) pixKey?: string | null;
  @IsOptional() @IsUUID() memberId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(2000) notes?: string | null;
}

export class UpdateContactDto extends CreateContactDto {
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255) declare name: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class ListContactsQueryDto extends PageQueryDto {
  @IsOptional() @Transform(bool) @IsBoolean() includeArchived?: boolean;
}

/* ───────── Lançamentos ───────── */

export class SplitDto {
  @IsUUID() costCenterId!: string;
  @IsInt() @Min(1) @Max(2_000_000_000) amountCents!: number;
}

export class InstallmentsDto {
  @IsInt() @Min(2) @Max(60) count!: number;
  @IsInt() @Min(1) @Max(12) intervalMonths!: number;
}

export class RecurrenceDto {
  @IsEnum(LedgerRecurrenceFrequency) frequency!: LedgerRecurrenceFrequency;
  @IsOptional() @IsDay() endDate?: string | null;
}

export class PaidDto {
  @IsDay() paidAt!: string;
  @IsOptional() @IsEnum(LedgerPaymentMethod) paymentMethod?: LedgerPaymentMethod;
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000_000) interestCents?: number;
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000_000) fineCents?: number;
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000_000) discountCents?: number;
}

export class CreateEntryDto {
  @IsEnum(LedgerEntryKind) kind!: LedgerEntryKind;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255) description!: string;
  @IsInt() @Min(1) @Max(2_000_000_000) amountCents!: number;
  @IsDay() competenceDate!: string;
  @IsOptional() @IsDay() dueDate?: string | null;
  @IsUUID() accountId!: string;
  @IsUUID() categoryId!: string;
  @IsOptional() @IsEnum(LedgerPaymentMethod) paymentMethod?: LedgerPaymentMethod | null;
  @IsOptional() @IsUUID() contactId?: string | null;
  @IsOptional() @IsUUID() memberId?: string | null;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(64) documentNumber?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(5000) notes?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => SplitDto) splits?: SplitDto[];
  @IsOptional() @ValidateNested() @Type(() => InstallmentsDto) installments?: InstallmentsDto;
  @IsOptional() @ValidateNested() @Type(() => RecurrenceDto) recurrence?: RecurrenceDto;
  @IsOptional() @ValidateNested() @Type(() => PaidDto) paid?: PaidDto;
}

export class UpdateEntryDto {
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255) description?: string;
  @IsOptional() @IsInt() @Min(1) @Max(2_000_000_000) amountCents?: number;
  @IsOptional() @IsDay() competenceDate?: string;
  @IsOptional() @IsDay() dueDate?: string | null;
  @IsOptional() @IsUUID() accountId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsEnum(LedgerPaymentMethod) paymentMethod?: LedgerPaymentMethod | null;
  @IsOptional() @IsUUID() contactId?: string | null;
  @IsOptional() @IsUUID() memberId?: string | null;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(64) documentNumber?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(5000) notes?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => SplitDto) splits?: SplitDto[];
}

export class PayEntryDto {
  @IsDay() paidAt!: string;
  @IsOptional() @IsUUID() accountId?: string;
  @IsOptional() @IsEnum(LedgerPaymentMethod) paymentMethod?: LedgerPaymentMethod;
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000_000) interestCents?: number;
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000_000) fineCents?: number;
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000_000) discountCents?: number;
}

export class BulkPayDto {
  @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) ids!: string[];
  @IsDay() paidAt!: string;
  @IsOptional() @IsUUID() accountId?: string;
  @IsOptional() @IsEnum(LedgerPaymentMethod) paymentMethod?: LedgerPaymentMethod;
}

export class CancelEntryDto {
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(255) reason!: string;
}

export class CreateTransferDto {
  @IsUUID() fromAccountId!: string;
  @IsUUID() toAccountId!: string;
  @IsInt() @Min(1) @Max(2_000_000_000) amountCents!: number;
  @IsDay() date!: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(255) description?: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(5000) notes?: string | null;
}

export class ListEntriesQueryDto extends PageQueryDto {
  @IsOptional() @IsEnum(LedgerEntryKind) kind?: LedgerEntryKind;
  @IsOptional() @IsEnum(LedgerEntryStatus) status?: LedgerEntryStatus;
  @IsOptional() @IsEnum(['competence', 'due', 'paid']) dateField?: 'competence' | 'due' | 'paid';
  @IsOptional() @IsDay() from?: string;
  @IsOptional() @IsDay() to?: string;
  @IsOptional() @IsUUID() accountId?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsUUID() costCenterId?: string;
  @IsOptional() @IsUUID() branchId?: string;
  @IsOptional() @IsUUID() memberId?: string;
  @IsOptional() @IsUUID() contactId?: string;
  @IsOptional() @IsEnum(LedgerEntrySource) source?: LedgerEntrySource;
  @IsOptional() @IsEnum(LedgerApprovalStatus) approvalStatus?: LedgerApprovalStatus;
}

export class UpdateRecurrenceDto {
  @IsOptional() @IsDay() endDate?: string | null;
}

/* ───────── Configurações ───────── */

export class PutSettingsDto {
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000_000) approvalThresholdCents?: number | null;
  @IsOptional() @IsUUID() gatewayAccountId?: string | null;
  @IsOptional() @IsUUID() cotasCategoryId?: string | null;
  @IsOptional() @IsUUID() eventsCategoryId?: string | null;
  @IsOptional() @IsUUID() titheCategoryId?: string | null;
  @IsOptional() @IsUUID() offeringCategoryId?: string | null;
  /** Ausente mantém o valor gravado; nulo limpa. */
  @IsOptional() @IsUUID() mediaPhotosCategoryId?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) remittancePercentBps?: number | null;
}
