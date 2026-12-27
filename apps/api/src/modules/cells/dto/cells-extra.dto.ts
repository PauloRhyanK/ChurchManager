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
import { CellConsolidationStatus, CellPlanningEventType, CellRoleKey } from '@prisma/client';
import { DAY_RE, OptionalDay, OptionalText, TIME_RE, emptyToUndefined, trimOrNull } from './helpers';

const DAY_MSG = { message: 'Informe a data no formato AAAA-MM-DD.' };
const TIME_MSG = { message: 'Informe a hora no formato HH:mm.' };

// ---------- planejamento ----------

export class SavePlanningEventDto {
  @IsOptional() @IsEnum(CellPlanningEventType) type?: CellPlanningEventType;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Informe o título.' })
  @MaxLength(200)
  title!: string;
  @OptionalText(4000) description?: string | null;
  @IsOptional() @IsBoolean() allDay?: boolean;
  @Matches(DAY_RE, DAY_MSG) startDate!: string;
  @OptionalDay() endDate?: string | null;
  @IsOptional() @Transform(trimOrNull) @Matches(TIME_RE, TIME_MSG) startTime?: string | null;
  @IsOptional() @Transform(trimOrNull) @Matches(TIME_RE, TIME_MSG) endTime?: string | null;
}

export class SaveRecessDto {
  @Matches(DAY_RE, DAY_MSG) startDate!: string;
  @Matches(DAY_RE, DAY_MSG) endDate!: string;
  @OptionalText(255) reason?: string | null;
}

export class CalendarQueryDto {
  @IsOptional() @Transform(emptyToUndefined) @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Transform(emptyToUndefined) @Matches(DAY_RE, DAY_MSG) to?: string;
  @IsOptional() @Transform(emptyToUndefined) @IsUUID() nodeId?: string;
}

// ---------- papéis ----------

export class RoleItemDto {
  @IsEnum(CellRoleKey) role!: CellRoleKey;
  @IsOptional() @Transform(trimOrNull) @IsUUID() memberId?: string | null;
}

export class PutRolesDto {
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => RoleItemDto) items!: RoleItemDto[];
  @IsOptional() @IsBoolean() rotate?: boolean;
}

// ---------- submetas e multiplicação ----------

export class SaveGoalsDto {
  @OptionalDay() multiplicationDate?: string | null;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) goalParticipants?: number | null;
  @IsOptional() @Transform(trimOrNull) @IsUUID() newHostMemberId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @IsUUID('all', { each: true }) traineeMemberIds?: string[];
}

export class MultiplyCellDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Informe o nome da nova célula.' })
  @MaxLength(160)
  name!: string;
  @IsUUID() leaderMemberId!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) assistantMemberIds?: string[];
  @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) participantMemberIds!: string[];
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(6) weekday?: number | null;
  @IsOptional() @Transform(trimOrNull) @Matches(TIME_RE, TIME_MSG) startsAt?: string | null;
  @IsOptional() @Transform(trimOrNull) @Matches(TIME_RE, TIME_MSG) endsAt?: string | null;
  @OptionalText(120) district?: string | null;
  @OptionalText(120) city?: string | null;
  /** Encerra a célula mãe (status "multiplicada"). Por padrão ela continua reunindo. */
  @IsOptional() @IsBoolean() endMother?: boolean;
}

// ---------- consolidação ----------

export class ConsolidationQueryDto {
  @IsOptional() @Transform(emptyToUndefined) @IsEnum(CellConsolidationStatus) status?: CellConsolidationStatus;
  @IsOptional() @Transform(emptyToUndefined) @IsUUID() cellId?: string;
  @IsOptional() @Transform(emptyToUndefined) @IsUUID() consolidatorId?: string;
  @IsOptional() @Transform(emptyToUndefined) @IsString() @MaxLength(120) q?: string;
}

export class CreateConsolidationDto {
  @IsUUID() memberId!: string;
  @IsOptional() @Transform(trimOrNull) @IsUUID() cellId?: string | null;
  @OptionalDay() decisionDate?: string | null;
  @OptionalText(120) source?: string | null;
}

export class MoveConsolidationDto {
  @IsEnum(CellConsolidationStatus) status!: CellConsolidationStatus;
  @IsOptional() @Transform(trimOrNull) @IsUUID() consolidatorMemberId?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsUUID() supervisorMemberId?: string | null;
  @OptionalText(255) reason?: string | null;
}

export class ConsolidationNoteDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Escreva a anotação.' })
  @MaxLength(4000)
  text!: string;
}

// ---------- supervisão ----------

export class SupervisionQueryDto {
  @IsOptional() @Transform(emptyToUndefined) @IsUUID() nodeId?: string;
  @IsOptional() @Transform(emptyToUndefined) @Matches(DAY_RE, DAY_MSG) from?: string;
  @IsOptional() @Transform(emptyToUndefined) @Matches(DAY_RE, DAY_MSG) to?: string;
}

// ---------- configurações (oferta → financeiro) ----------

export class PutCellSettingsDto {
  @IsOptional() @Transform(trimOrNull) @IsUUID() offeringAccountId?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsUUID() offeringCategoryId?: string | null;
  @IsOptional() @Transform(trimOrNull) @IsUUID() offeringCostCenterId?: string | null;
}

// ---------- público ----------

export class PublicCellsQueryDto {
  @IsOptional() @Transform(emptyToUndefined) @IsString() @MaxLength(120) q?: string;
  @IsOptional() @Transform(emptyToUndefined) @Type(() => Number) @IsInt() @Min(0) @Max(6) weekday?: number;
  @IsOptional() @Transform(emptyToUndefined) @IsString() @MaxLength(120) city?: string;
  @IsOptional() @Transform(emptyToUndefined) @IsString() @MaxLength(120) district?: string;
  @IsOptional() @Transform(({ value }) => (value === 'true' || value === '1' ? true : value === 'false' || value === '0' ? false : undefined)) @IsBoolean() online?: boolean;
}
