import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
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
import { CellFrequency, CellKind, CellLeaderRole } from '@prisma/client';
import { PageQueryDto } from '../../../common/pagination';
import { DAY_RE, OptionalDay, OptionalText, TIME_RE, emptyToUndefined, trimOrNull } from './helpers';

const name = (min: number, max: number) => [
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value)),
  IsString(),
  MinLength(min, { message: 'Informe o nome.' }),
  MaxLength(max),
];
function Name(min: number, max: number): PropertyDecorator {
  return (target, key) => name(min, max).forEach((d) => (d as PropertyDecorator)(target, key));
}

const toBool = ({ value }: { value: unknown }) =>
  value === true || value === 'true' || value === '1' ? true : value === false || value === 'false' || value === '0' ? false : value;

// ---------- estrutura ----------

export class CreateNodeTypeDto {
  @Name(2, 80) name!: string;
}

export class UpdateNodeTypeDto {
  @IsOptional() @Name(2, 80) name?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class CreateNodeDto {
  @IsUUID() typeId!: string;
  @IsOptional() @Transform(trimOrNull) @IsUUID() parentId?: string | null;
  @Name(2, 120) name!: string;
  @IsOptional() @Transform(trimOrNull) @IsUUID() branchId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) leaderMemberIds?: string[];
}

export class UpdateNodeDto {
  @IsOptional() @IsUUID() typeId?: string;
  @IsOptional() @Transform(trimOrNull) @IsUUID() parentId?: string | null;
  @IsOptional() @Name(2, 120) name?: string;
  @IsOptional() @Transform(trimOrNull) @IsUUID() branchId?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) leaderMemberIds?: string[];
}

export class CreateLessonDto {
  @Name(2, 200) title!: string;
  @OptionalText(4000) description?: string | null;
  @OptionalText(2048) linkUrl?: string | null;
  @IsOptional() @IsBoolean() published?: boolean;
}

export class UpdateLessonDto {
  @IsOptional() @Name(2, 200) title?: string;
  @OptionalText(4000) description?: string | null;
  @OptionalText(2048) linkUrl?: string | null;
  @IsOptional() @IsBoolean() published?: boolean;
}

// ---------- células ----------

export class LeaderItemDto {
  @IsUUID() memberId!: string;
  @IsEnum(CellLeaderRole) role!: CellLeaderRole;
}

export class CellFieldsDto {
  @IsOptional() @Name(2, 160) name?: string;
  @IsOptional() @IsEnum(CellKind) kind?: CellKind;
  @OptionalText(4000) description?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(6) weekday?: number | null;
  @IsOptional() @Transform(trimOrNull) @Matches(TIME_RE, { message: 'Informe a hora no formato HH:mm.' }) startsAt?: string | null;
  @IsOptional() @Transform(trimOrNull) @Matches(TIME_RE, { message: 'Informe a hora no formato HH:mm.' }) endsAt?: string | null;
  @IsOptional() @IsEnum(CellFrequency) frequency?: CellFrequency;
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\D/g, '') || null : value))
  @Matches(/^\d{8}$/, { message: 'CEP inválido.' })
  zipCode?: string | null;
  @OptionalText(255) street?: string | null;
  @OptionalText(20) streetNumber?: string | null;
  @OptionalText(120) complement?: string | null;
  @OptionalText(120) district?: string | null;
  @OptionalText(120) city?: string | null;
  @IsOptional() @Transform(trimOrNull) @Matches(/^[A-Za-z]{2}$/, { message: 'UF inválida.' }) state?: string | null;
  @IsOptional() @IsNumber() @Min(-90) @Max(90) latitude?: number | null;
  @IsOptional() @IsNumber() @Min(-180) @Max(180) longitude?: number | null;
  @IsOptional() @IsBoolean() isOnline?: boolean;
  @OptionalText(2048) onlineUrl?: string | null;
  @IsOptional() @IsBoolean() isPublic?: boolean;
  @IsOptional() @IsBoolean() publicLeaderContact?: boolean;
  @IsOptional() @IsBoolean() rolesRotate?: boolean;
  @IsOptional() @Transform(trimOrNull) @IsUUID() nodeId?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsUUID() branchId?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsUUID() originCellId?: string | null;
}

export class CreateCellDto extends CellFieldsDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => LeaderItemDto)
  leaders?: LeaderItemDto[];
}

export class UpdateCellDto extends CellFieldsDto {}

export class ReplaceLeadersDto {
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => LeaderItemDto)
  items!: LeaderItemDto[];
}

export class CloseCellDto {
  @OptionalText(255) reason?: string | null;
}

export class ListCellsQueryDto extends PageQueryDto {
  @IsOptional() @Transform(emptyToUndefined) @IsString() @Matches(/^(name|status)$/) sort?: string;
  @IsOptional() @Transform(emptyToUndefined) @IsString() @Matches(/^(asc|desc)$/) order?: 'asc' | 'desc';
  @IsOptional() @Transform(emptyToUndefined) @IsUUID() nodeId?: string;
  @IsOptional() @Transform(emptyToUndefined) @IsUUID() supervisorId?: string;
  @IsOptional() @Transform(emptyToUndefined) @IsUUID() branchId?: string;
  @IsOptional() @Transform(emptyToUndefined) @Type(() => Number) @IsInt() @Min(0) @Max(6) weekday?: number;
  @IsOptional() @Transform(emptyToUndefined) @IsString() @Matches(/^(ACTIVE|CLOSED|MULTIPLIED)$/) status?: string;
}

export class AddParticipantsDto {
  @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) memberIds!: string[];
  @OptionalDay() joinedAt?: string | null;
}

export class LeaveParticipantDto {
  @OptionalText(255) reason?: string | null;
  @OptionalDay() leftAt?: string | null;
}

// ---------- reuniões ----------

export class NewVisitorDto {
  /** Fez uma decisão por Cristo nesta reunião. */
  @IsOptional() @IsBoolean() decided?: boolean;
  @Name(2, 255) fullName!: string;
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\D/g, '') || null : value))
  @IsString()
  @MaxLength(20)
  phone?: string | null;
}

export class SaveMeetingDto {
  @Matches(DAY_RE, { message: 'Informe a data no formato AAAA-MM-DD.' }) date!: string;
  @IsOptional() @IsBoolean() canceled?: boolean;
  @OptionalText(255) cancelReason?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsUUID() speakerMemberId?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsUUID() lessonId?: string | null;
  @OptionalText(255) otherTopic?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(3) godPresence?: number | null;
  @OptionalText(4000) happenings?: string | null;
  @IsOptional() @IsBoolean() supervisorVisit?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(9999) decisionsCount?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000_000) offeringCents?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(300) @IsUUID('all', { each: true }) presentMemberIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) visitorMemberIds?: string[];
  /** Quem fez a decisão por Cristo (presentes ou visitantes já cadastrados): vira item da consolidação. */
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) decisionMemberIds?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => NewVisitorDto)
  newVisitors?: NewVisitorDto[];
}

export class RangeQueryDto {
  @IsOptional() @Transform(emptyToUndefined) @Matches(DAY_RE, { message: 'Informe a data no formato AAAA-MM-DD.' }) from?: string;
  @IsOptional() @Transform(emptyToUndefined) @Matches(DAY_RE, { message: 'Informe a data no formato AAAA-MM-DD.' }) to?: string;
}

export { toBool };
