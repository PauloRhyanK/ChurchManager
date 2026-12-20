import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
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
import {
  MemberAdmissionType,
  MemberConsentPurpose,
  MemberMaritalStatus,
  MemberRelationType,
  MemberSex,
  MemberStatus,
} from '@prisma/client';
import { IsCpf } from '../../../common/is-cpf.validator';
import { PageQueryDto } from '../../../common/pagination';
import { OptionalDate, OptionalDigits, OptionalText } from './dto-helpers';

const emptyToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? null : value;

/** Campos de escrita da ficha, todos opcionais. `status` não entra aqui. */
export class MemberFieldsDto {
  @OptionalText(255)
  socialName?: string | null;

  @IsOptional()
  @Transform(emptyToNull)
  @IsCpf()
  cpf?: string | null;

  @OptionalText(32)
  rg?: string | null;

  @OptionalDate()
  birthDate?: string | null;

  @IsOptional()
  @Transform(emptyToNull)
  @IsEnum(MemberSex)
  sex?: MemberSex | null;

  @IsOptional()
  @Transform(emptyToNull)
  @IsEnum(MemberMaritalStatus)
  maritalStatus?: MemberMaritalStatus | null;

  @OptionalDate()
  weddingDate?: string | null;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() || null : value))
  @IsEmail({}, { message: 'E-mail inválido.' })
  @MaxLength(255)
  email?: string | null;

  @OptionalDigits(20)
  phone?: string | null;

  @IsOptional()
  @IsBoolean()
  phoneIsWhatsapp?: boolean;

  @OptionalDigits(8)
  @Matches(/^\d{8}$/, { message: 'CEP deve ter 8 dígitos.' })
  zipCode?: string | null;

  @OptionalText(255)
  street?: string | null;

  @OptionalText(20)
  streetNumber?: string | null;

  @OptionalText(120)
  complement?: string | null;

  @OptionalText(120)
  district?: string | null;

  @OptionalText(120)
  city?: string | null;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() || null : value,
  )
  @Matches(/^[A-Z]{2}$/, { message: 'UF deve ter 2 letras.' })
  state?: string | null;

  @IsOptional()
  @Transform(emptyToNull)
  @IsUUID()
  branchId?: string | null;

  @IsOptional()
  @Transform(emptyToNull)
  @IsUUID()
  titleId?: string | null;

  @OptionalDate()
  conversionDate?: string | null;

  @OptionalDate()
  waterBaptismDate?: string | null;

  @OptionalText(255)
  waterBaptismChurch?: string | null;

  @OptionalDate()
  holySpiritBaptismDate?: string | null;

  @OptionalDate()
  membershipDate?: string | null;

  @IsOptional()
  @Transform(emptyToNull)
  @IsEnum(MemberAdmissionType)
  admissionType?: MemberAdmissionType | null;

  @OptionalText(255)
  originChurch?: string | null;

  @OptionalText(120)
  occupation?: string | null;

  @OptionalText(120)
  education?: string | null;

  @OptionalText(255)
  howFoundChurch?: string | null;

  @OptionalText(5000)
  adminNotes?: string | null;

  /** Valores dos campos personalizados, por chave. `null` limpa o valor. */
  @IsOptional()
  @IsObject()
  customFields?: Record<string, string | number | boolean | null>;
}

export class CreateMemberDto extends MemberFieldsDto {
  @IsString()
  @MinLength(2, { message: 'Informe o nome completo.' })
  @MaxLength(255)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  fullName!: string;

  @IsOptional()
  @IsEnum(MemberStatus)
  status?: MemberStatus;
}

export class UpdateMemberDto extends MemberFieldsDto {
  @IsOptional()
  @IsString()
  @MinLength(2, { message: 'Informe o nome completo.' })
  @MaxLength(255)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  fullName?: string;
}

const toStringList = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  const arr = Array.isArray(value) ? value : String(value).split(',');
  const out = arr.map((v) => String(v).trim()).filter(Boolean);
  return out.length ? out : undefined;
};

const toBool = ({ value }: { value: unknown }) => value === true || value === 'true' || value === '1';

export class ListMembersQueryDto extends PageQueryDto {
  @IsOptional()
  @Transform(toStringList)
  @IsEnum(MemberStatus, { each: true })
  status?: MemberStatus[];

  @IsOptional()
  @Transform(emptyToNull)
  @IsUUID()
  branchId?: string;

  @IsOptional()
  @Transform(emptyToNull)
  @IsUUID()
  ministryId?: string;

  @IsOptional()
  @Transform(emptyToNull)
  @IsUUID()
  titleId?: string;

  @IsOptional()
  @Transform(emptyToNull)
  @IsEnum(MemberSex)
  sex?: MemberSex;

  @IsOptional()
  @Transform(({ value }) => (value === '' || value === null ? undefined : Number(value)))
  @IsInt()
  @Min(1)
  @Max(12)
  birthMonth?: number;

  /** `YYYY-MM-DD`: só quem se converteu a partir desta data. */
  @IsOptional()
  @Transform(emptyToNull)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Informe a data no formato AAAA-MM-DD.' })
  convertedSince?: string;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  archived?: boolean;

  @IsOptional()
  @IsIn(['name', 'createdAt', 'birthDate', 'status'])
  sort?: 'name' | 'createdAt' | 'birthDate' | 'status';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';
}

export class LookupQueryDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsString()
  @MaxLength(120)
  q?: string;

  /** Resolve fichas já escolhidas (para mostrar nome e foto no seletor). */
  @IsOptional()
  @Transform(toStringList)
  @IsArray()
  @IsUUID('all', { each: true })
  ids?: string[];
}

export class ChangeStatusDto {
  @IsEnum(MemberStatus)
  status!: MemberStatus;

  @OptionalText(255)
  reason?: string | null;

  @OptionalDate()
  date?: string | null;
}

export class CreateRelationshipDto {
  @IsEnum(MemberRelationType)
  type!: MemberRelationType;

  @IsOptional()
  @Transform(emptyToNull)
  @IsUUID()
  relatedMemberId?: string | null;

  @OptionalText(255)
  relatedName?: string | null;
}

export class MinistryItemDto {
  @IsUUID()
  ministryId!: string;

  @OptionalText(120)
  roleName?: string | null;

  @IsOptional()
  @IsBoolean()
  isLeader?: boolean;

  @OptionalDate()
  joinedAt?: string | null;
}

export class ReplaceMinistriesDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MinistryItemDto)
  items!: MinistryItemDto[];
}

export class CreateTimelineNoteDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  title!: string;

  @OptionalText(5000)
  description?: string | null;

  @OptionalDate()
  date?: string | null;
}

export class CreateConsentDto {
  @IsEnum(MemberConsentPurpose)
  purpose!: MemberConsentPurpose;

  @IsIn(['IN_PERSON', 'DOCUMENT', 'SELF_SERVICE'])
  method!: 'IN_PERSON' | 'DOCUMENT' | 'SELF_SERVICE';

  /** Sem versão/texto, vale o termo vigente da igreja. */
  @OptionalText(32)
  termVersion?: string | null;

  @OptionalText(10000)
  termText?: string | null;

  @OptionalDate()
  grantedAt?: string | null;
}

export class RevokeConsentDto {
  @OptionalText(255)
  reason?: string | null;
}

export class UserLinkDto {
  @IsOptional()
  @IsUUID()
  adminUserId!: string | null;
}

export class UpsertTitleDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  name!: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class UpdateTitleDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  name?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export const FIELD_TYPES = ['TEXT', 'NUMBER', 'DATE', 'BOOLEAN', 'SELECT'] as const;

export class CreateFieldDefinitionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  label!: string;

  @IsIn(FIELD_TYPES)
  type!: (typeof FIELD_TYPES)[number];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  options?: string[];

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

/** O tipo e a chave não mudam depois de criados: os valores já gravados dependem deles. */
export class UpdateFieldDefinitionDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  label?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  options?: string[];

  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

export class ConsentTermItemDto {
  @IsEnum(MemberConsentPurpose)
  purpose!: MemberConsentPurpose;

  @IsString()
  @MinLength(1)
  @MaxLength(32)
  version!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  text!: string;
}

export class PutConsentTermsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ConsentTermItemDto)
  items!: ConsentTermItemDto[];
}
