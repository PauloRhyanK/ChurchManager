import { applyDecorators } from '@nestjs/common';
import { MediaChannel, MediaRuleAction, MediaRuleRunOutcome, MediaRuleTrigger } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { PageQueryDto } from '../../../../common/pagination';
import { RequiredText, StrictBoolean } from '../../../church/dto/field-decorators';
import { BOARD_COLUMNS, type BoardColumn } from '../../tasks/task-transitions';
import { NOTIFY_TARGETS, type NotifyTarget, STALE_STATUSES, type StaleStatus } from '../rule-shape';

const NAME_MAX = 120;
const MESSAGE_MAX = 500;
const ITEM_MAX = 255;
const FILTER_MAX = 100;

const maxChars = (max: number, each = false) =>
  MaxLength(max, { each, message: `$property deve ter no máximo ${max} caracteres` });
const trimAll = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value.map((v: unknown) => (typeof v === 'string' ? v.trim() : v)) : value;

const List = (max: number) =>
  applyDecorators(
    IsOptional(),
    IsArray({ message: '$property deve ser uma lista' }),
    ArrayMaxSize(max, { message: `$property deve ter no máximo ${max} itens` }),
    ArrayUnique({ message: '$property não pode repetir' }),
  );
const IdList = () =>
  applyDecorators(List(FILTER_MAX), IsUUID('all', { each: true, message: '$property deve ter só ids válidos' }));
const IntBetween = (min: number, max: number) =>
  applyDecorators(
    IsOptional(),
    IsInt({ message: '$property deve ser um número inteiro' }),
    Min(min, { message: `$property deve ser no mínimo ${min}` }),
    Max(max, { message: `$property deve ser no máximo ${max}` }),
  );

/** Parâmetros do gatilho, filtros e parâmetros da ação. Os limites são daqui (400); a combinação, de `toRuleShape` (422). */
class RuleFieldsDto {
  @IsOptional()
  @StrictBoolean()
  active?: boolean;

  @IsOptional()
  @IsIn(BOARD_COLUMNS, { message: '$property deve ser uma coluna do quadro' })
  toStatus?: BoardColumn | null;

  @IsOptional()
  @IsIn(STALE_STATUSES, { message: '$property deve ser uma coluna em que a demanda pode ficar parada' })
  staleStatus?: StaleStatus | null;

  @IntBetween(2, 60)
  days?: number | null;

  @IntBetween(0, 7)
  daysBefore?: number | null;

  @IdList()
  pieceTypeIds?: string[] | null;

  @List(FILTER_MAX)
  @IsEnum(MediaChannel, { each: true, message: '$property deve ter só canais da lista' })
  channels?: MediaChannel[] | null;

  @IdList()
  ministryIds?: string[] | null;

  @IsOptional()
  @StrictBoolean()
  urgentOnly?: boolean | null;

  @IsOptional()
  @IsUUID('all', { message: '$property deve ser um id válido' })
  assignUserId?: string | null;

  @IsOptional()
  @StrictBoolean()
  overwrite?: boolean | null;

  @Transform(trimAll)
  @List(10)
  @IsString({ each: true, message: '$property deve ter só textos' })
  @IsNotEmpty({ each: true, message: '$property não pode ter item vazio' })
  @maxChars(ITEM_MAX, true)
  checklistItems?: string[] | null;

  @List(NOTIFY_TARGETS.length)
  @IsIn(NOTIFY_TARGETS, { each: true, message: '$property deve ter só destinos da lista' })
  notifyTo?: NotifyTarget[] | null;

  @Transform(trimAll)
  @List(5)
  @IsEmail({}, { each: true, message: '$property deve ter só e-mails válidos' })
  @maxChars(255, true)
  notifyEmails?: string[] | null;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value))
  @IsString({ message: '$property deve ser um texto' })
  @maxChars(MESSAGE_MAX)
  message?: string | null;
}

export class CreateRuleDto extends RuleFieldsDto {
  @RequiredText()
  @maxChars(NAME_MAX)
  name!: string;

  @IsEnum(MediaRuleTrigger, { message: '$property deve ser um gatilho da lista' })
  trigger!: MediaRuleTrigger;

  @IsEnum(MediaRuleAction, { message: '$property deve ser uma ação da lista' })
  action!: MediaRuleAction;
}

/** Campo ausente não muda; `null` limpa. */
export class UpdateRuleDto extends RuleFieldsDto {
  @RequiredText({ partial: true })
  @maxChars(NAME_MAX)
  name?: string;

  @ValidateIf((_, v) => v !== undefined)
  @IsEnum(MediaRuleTrigger, { message: '$property deve ser um gatilho da lista' })
  trigger?: MediaRuleTrigger;

  @ValidateIf((_, v) => v !== undefined)
  @IsEnum(MediaRuleAction, { message: '$property deve ser uma ação da lista' })
  action?: MediaRuleAction;
}

export class RuleOrderDto {
  @IsArray({ message: '$property deve ser uma lista' })
  @IsUUID('all', { each: true, message: '$property deve ter só ids válidos' })
  ids!: string[];
}

export class RuleRunsQueryDto extends PageQueryDto {
  @IsOptional()
  @IsUUID('all', { message: '$property deve ser um id válido' })
  ruleId?: string;

  @IsOptional()
  @IsEnum(MediaRuleRunOutcome, { message: '$property deve ser um resultado da lista' })
  outcome?: MediaRuleRunOutcome;
}
