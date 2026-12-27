import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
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
import { ScalePeriod, ScalePeriodicity, ScaleRoleStatus } from '@prisma/client';
import { PageQueryDto } from '../../../common/pagination';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_MSG = 'Informe a data no formato AAAA-MM-DD.';
const TIME_MSG = 'Informe a hora no formato HH:MM.';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const s = value.trim();
  return s === '' ? null : s;
};
/** `?ids=a,b` → ['a','b'] */
const csv = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.split(',').map((s) => s.trim()).filter(Boolean) : value;
const toBool = ({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);

// ---------- Catálogo ----------
export class CreateAreaDto {
  @IsUUID() ministryId!: string;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(120) name!: string;
}
export class UpdateAreaDto {
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(120) name!: string;
}

export class CreateRoleDto {
  @IsUUID() ministryId!: string;
  @IsOptional() @IsUUID() areaId?: string | null;
  @Transform(trim) @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(2000) instructions?: string | null;
  @IsOptional() @IsBoolean() isGeneric?: boolean;
}
export class UpdateRoleDto {
  @IsOptional() @IsUUID() areaId?: string | null;
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(2000) instructions?: string | null;
  @IsOptional() @IsBoolean() isGeneric?: boolean;
  @IsOptional() @IsBoolean() active?: boolean;
}

// ---------- Voluntários ----------
export class ListVolunteersQueryDto extends PageQueryDto {
  @IsOptional() @IsUUID() ministryId?: string;
  @IsOptional() @IsUUID() roleId?: string;
}

export class VolunteerRoleItemDto {
  @IsUUID() roleId!: string;
  @IsInt() @Min(1) @Max(6) priority!: number;
  @IsEnum(ScaleRoleStatus) status!: ScaleRoleStatus;
}
export class AvailabilityItemDto {
  @IsInt() @Min(0) @Max(6) weekday!: number;
  @IsEnum(ScalePeriod) period!: ScalePeriod;
}
export class SaveVolunteerDto {
  @IsArray() @ArrayMinSize(1, { message: 'O voluntário precisa de ao menos uma função.' }) @ArrayMaxSize(80)
  @ValidateNested({ each: true }) @Type(() => VolunteerRoleItemDto)
  roles!: VolunteerRoleItemDto[];

  @IsArray() @ArrayMaxSize(21)
  @ValidateNested({ each: true }) @Type(() => AvailabilityItemDto)
  availability!: AvailabilityItemDto[];
}
export class ReplaceAvailabilityDto {
  @IsArray() @ArrayMaxSize(21)
  @ValidateNested({ each: true }) @Type(() => AvailabilityItemDto)
  items!: AvailabilityItemDto[];
}
export class CreateBlockDto {
  @Matches(DATE_RE, { message: DATE_MSG }) from!: string;
  @Matches(DATE_RE, { message: DATE_MSG }) to!: string;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(255) reason?: string | null;
}

// ---------- Eventos ----------
export class ListEventsQueryDto extends PageQueryDto {
  @IsOptional() @Matches(DATE_RE, { message: DATE_MSG }) from?: string;
  @IsOptional() @Matches(DATE_RE, { message: DATE_MSG }) to?: string;
  @IsOptional() @IsUUID() ministryId?: string;
  @IsOptional() @IsIn(['EMPTY', 'DRAFT', 'DONE']) status?: 'EMPTY' | 'DRAFT' | 'DONE';
}
export class CalendarQueryDto {
  @Matches(DATE_RE, { message: DATE_MSG }) from!: string;
  @Matches(DATE_RE, { message: DATE_MSG }) to!: string;
  @IsOptional() @IsUUID() ministryId?: string;
}
export class SourcesQueryDto {
  @IsOptional() @Matches(DATE_RE, { message: DATE_MSG }) from?: string;
}

export class CreateEventDto {
  /** Opcional quando vem de culto ou evento existente (usa o nome dele). */
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(160) name?: string;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(4000) description?: string | null;
  @IsOptional() @Matches(DATE_RE, { message: DATE_MSG }) date?: string;
  @IsOptional() @Matches(TIME_RE, { message: TIME_MSG }) startTime?: string;
  @IsOptional() @Transform(trimOrNull) @Matches(TIME_RE, { message: TIME_MSG }) endTime?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(255) location?: string | null;
  @IsOptional() @IsUUID() branchId?: string | null;
  @IsOptional() @IsUUID() worshipServiceId?: string | null;
  @IsOptional() @IsUUID() eventId?: string | null;
  @IsArray() @ArrayMaxSize(60) @IsUUID('all', { each: true }) ministryIds!: string[];
  @IsOptional() @IsUUID() copyFromEventId?: string | null;
  @IsOptional() @IsEnum(ScalePeriodicity) periodicity?: ScalePeriodicity | null;
  @IsOptional() @Matches(DATE_RE, { message: DATE_MSG }) repeatUntil?: string | null;
}

export class UpdateEventDto {
  @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(160) name?: string;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(4000) description?: string | null;
  @IsOptional() @Matches(DATE_RE, { message: DATE_MSG }) date?: string;
  @IsOptional() @Matches(TIME_RE, { message: TIME_MSG }) startTime?: string;
  @IsOptional() @Transform(trimOrNull) @Matches(TIME_RE, { message: TIME_MSG }) endTime?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(255) location?: string | null;
  @IsOptional() @IsUUID() worshipServiceId?: string | null;
  @IsOptional() @IsUUID() eventId?: string | null;
}
export class ScopeQueryDto {
  /** `this` = só este; `series` = este e os próximos da recorrência. */
  @IsOptional() @IsIn(['this', 'series']) scope?: 'this' | 'series';
}
export class EventMinistriesDto {
  @IsArray() @ArrayMaxSize(60) @IsUUID('all', { each: true }) ministryIds!: string[];
}
export class SlotItemDto {
  @IsUUID() roleId!: string;
  @IsInt() @Min(0) @Max(200) minVolunteers!: number;
  @IsInt() @Min(1) @Max(200) maxVolunteers!: number;
}
export class SaveSlotsDto {
  @IsArray() @ArrayMinSize(1, { message: 'Mantenha ao menos uma função na escala.' }) @ArrayMaxSize(100)
  @ValidateNested({ each: true }) @Type(() => SlotItemDto)
  items!: SlotItemDto[];
}

// ---------- Montagem ----------
export class GridQueryDto {
  @IsUUID() ministryId!: string;
  @Transform(csv) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(12) @IsUUID('all', { each: true }) eventIds!: string[];
}
export class CandidatesQueryDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(120) q?: string;
}
export class AssignDto {
  @IsUUID() slotId!: string;
  @IsUUID() memberId!: string;
  /** O líder já viu os avisos e quer escalar mesmo assim. */
  @IsOptional() @IsBoolean() confirm?: boolean;
  /** Cadastra a função no voluntário ("para eventos futuros"). */
  @IsOptional() @IsBoolean() addRole?: boolean;
}
export class RemoveVolunteeringQueryDto {
  @IsOptional() @Transform(toBool) @IsBoolean() notify?: boolean;
}
export class NotifyDto {
  @IsUUID() ministryId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(12) @IsUUID('all', { each: true }) eventIds!: string[];
}

// ---------- Minhas escalas ----------
export class DeclineDto {
  @IsOptional() @Transform(trimOrNull) @IsString() @MaxLength(255) reason?: string | null;
}

// ---------- Configurações ----------
export class SettingsDto {
  @IsOptional() @IsBoolean() autoConfirm?: boolean;
  @IsOptional() @IsBoolean() swapAllowed?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(60) swapDeadlineDays?: number;
  @IsOptional() @IsInt() @Min(1) @Max(7) maxDaysPerWeek?: number;
  @IsOptional() @IsBoolean() blockOnWeeklyLimit?: boolean;
  @IsOptional() @IsBoolean() requireRoleValidation?: boolean;
  @IsOptional() @IsBoolean() oneSchedulePerDay?: boolean;
  @IsOptional() @IsBoolean() notifyLeadersOnSwap?: boolean;
  @IsOptional() @IsBoolean() swapRequiresApproval?: boolean;
}
/** Campo `null` volta a valer o da igreja. */
export class MinistrySettingsDto {
  @IsOptional() @IsBoolean() autoConfirm?: boolean | null;
  @IsOptional() @IsBoolean() swapAllowed?: boolean | null;
  @IsOptional() @IsInt() @Min(0) @Max(60) swapDeadlineDays?: number | null;
  @IsOptional() @IsInt() @Min(1) @Max(7) maxDaysPerWeek?: number | null;
  @IsOptional() @IsBoolean() requireRoleValidation?: boolean | null;
  @IsOptional() @IsBoolean() oneSchedulePerDay?: boolean | null;
  @IsOptional() @IsBoolean() swapRequiresApproval?: boolean | null;
}
