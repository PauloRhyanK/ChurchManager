import { Transform, Type } from 'class-transformer';
import {
  IsIn, IsInt, IsNotEmptyObject, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf,
  ValidateNested,
} from 'class-validator';
import { MemberConsentPurpose } from '@prisma/client';
import { IsCpf } from '../../../common/is-cpf.validator';
import { PageQueryDto } from '../../../common/pagination';
import { OptionalText } from '../dto/dto-helpers';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const upperOrNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() || null : value);
const textOrNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
const digitsOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string' || !value.trim()) return typeof value === 'string' ? null : value;
  // Texto sem nenhum dígito é erro, não pedido para apagar.
  return value.replace(/\D/g, '') || value;
};
const emptyToUndefined = ({ value }: { value: unknown }) => (value === '' ? undefined : value);
/** Aceita `null`, mas a chave precisa vir. */
const NotNull = () => ValidateIf((_, value) => value !== null);

// ---------- membro ----------

export class LinkRequestDto {
  @Transform(trim)
  @IsString()
  @MinLength(2, { message: 'Informe o nome completo.' })
  @MaxLength(255)
  fullName!: string;

  @IsCpf({ message: 'Informe um CPF válido.' })
  cpf!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Informe a data no formato AAAA-MM-DD.' })
  birthDate!: string;
}

export class SiteAddressDto {
  @NotNull() @Transform(digitsOrNull) @Matches(/^\d{8}$/, { message: 'CEP deve ter 8 dígitos.' })
  zipCode!: string | null;

  @NotNull() @Transform(textOrNull) @IsString() @MaxLength(255)
  street!: string | null;

  @NotNull() @Transform(textOrNull) @IsString() @MaxLength(20)
  streetNumber!: string | null;

  @NotNull() @Transform(textOrNull) @IsString() @MaxLength(120)
  complement!: string | null;

  @NotNull() @Transform(textOrNull) @IsString() @MaxLength(120)
  district!: string | null;

  @NotNull() @Transform(textOrNull) @IsString() @MaxLength(120)
  city!: string | null;

  @NotNull() @Transform(upperOrNull) @Matches(/^[A-Z]{2}$/, { message: 'UF deve ter 2 letras.' })
  state!: string | null;
}

export class UpdateContactDto {
  /** `null` limpa; ausente não muda. */
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @Transform(digitsOrNull)
  @Matches(/^\d{1,20}$/, { message: 'Informe um telefone válido.' })
  phone?: string | null;

  /** Troca o endereço inteiro: as sete chaves precisam vir, com `null` no que estiver vazio. */
  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @IsNotEmptyObject()
  @ValidateNested()
  @Type(() => SiteAddressDto)
  address?: SiteAddressDto;
}

export const CHANGE_FIELDS = ['fullName', 'socialName', 'email', 'birthDate', 'cpf'] as const;
export type ChangeField = (typeof CHANGE_FIELDS)[number];

export class CreateChangeRequestDto {
  @IsIn(CHANGE_FIELDS)
  field!: ChangeField;

  /** As regras de cada campo são as da ficha; ver `SiteProfileService.createChange`. */
  @NotNull()
  @IsString()
  value!: string | null;
}

export class ContributionsQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1900) @Max(2200)
  year?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page: number = 1;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50)
  pageSize: number = 20;
}

export class StatementQueryDto {
  @Type(() => Number) @IsInt() @Min(1900) @Max(2200)
  year!: number;
}

export class RegistrationsQueryDto {
  @IsOptional() @IsIn(['upcoming', 'past'])
  period: 'upcoming' | 'past' = 'upcoming';

  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page: number = 1;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50)
  pageSize: number = 20;
}

export class GrantConsentDto {
  @IsIn([MemberConsentPurpose.COMMUNICATION, MemberConsentPurpose.IMAGE])
  purpose!: MemberConsentPurpose;

  @IsString() @MinLength(1) @MaxLength(32)
  termVersion!: string;
}

export class RevokeOwnConsentDto {
  @OptionalText(255)
  reason?: string | null;
}

// ---------- equipe ----------

export const REQUEST_STATUS = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELED'] as const;

export class ListSiteRequestsQueryDto extends PageQueryDto {
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(REQUEST_STATUS)
  status?: (typeof REQUEST_STATUS)[number];
}

export class LinkDetailQueryDto {
  /** Ficha escolhida na busca, para comparar com o declarado. */
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUUID()
  memberId?: string;
}

export const VERIFIED_BY = ['IN_PERSON', 'PHONE', 'DOCUMENT'] as const;

export class ApproveLinkDto {
  @IsUUID()
  memberId!: string;

  @IsIn(VERIFIED_BY, { message: 'Diga como a pessoa foi conferida.' })
  verifiedBy!: (typeof VERIFIED_BY)[number];

  @OptionalText(255)
  note?: string | null;
}

export class SiteReasonDto {
  @Transform(trim) @IsString() @MinLength(2, { message: 'Informe o motivo.' }) @MaxLength(255)
  reason!: string;
}

export class RejectChangeDto {
  @Transform(trim) @IsString() @MinLength(2, { message: 'Escreva a mensagem que a pessoa vai ler.' }) @MaxLength(255)
  message!: string;
}
