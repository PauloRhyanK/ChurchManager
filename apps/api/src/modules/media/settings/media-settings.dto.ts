import { applyDecorators } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { RequiredText, StrictBoolean } from '../../church/dto/field-decorators';
import {
  PIECE_TYPE_APPROVER_TYPES,
  PIECE_TYPE_QUESTION_TYPES,
  type PieceTypeApprover,
  type PieceTypeQuestion,
} from './media-piece-type-defaults';

/** Pode faltar, mas não pode vir `null` (a coluna não aceita nulo). */
const Optional = () => ValidateIf((_, value: unknown) => value !== undefined);

const trimEach = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value.map((v: unknown) => (typeof v === 'string' ? v.trim() : v)) : value;

const maxChars = (max: number, each = false) =>
  MaxLength(max, { each, message: `$property deve ter no máximo ${max} caracteres` });

/** Texto opcional: aparado; vazio vira `null` (limpa o campo). */
function OptionalText(max: number) {
  return applyDecorators(
    IsOptional(),
    Transform(({ value }: { value: unknown }) => {
      if (typeof value !== 'string') return value;
      const s = value.trim();
      return s === '' ? null : s;
    }),
    IsString({ message: '$property deve ser um texto' }),
    maxChars(max),
  );
}

function IntBetween(min: number, max: number) {
  return applyDecorators(
    IsInt({ message: '$property deve ser um número inteiro' }),
    Min(min, { message: `$property deve ser no mínimo ${min}` }),
    Max(max, { message: `$property deve ser no máximo ${max}` }),
  );
}

// ---------- tipos de peça ----------

export class PieceTypeQuestionDto implements PieceTypeQuestion {
  @IsString({ message: '$property deve ser um texto' })
  @Matches(/^[a-z][a-z0-9_]{0,31}$/, {
    message: '$property deve começar com letra minúscula e ter só letras minúsculas, números e _ (até 32)',
  })
  key!: string;

  @RequiredText()
  @maxChars(120)
  label!: string;

  @IsIn(PIECE_TYPE_QUESTION_TYPES, { message: '$property deve ser TEXT, NUMBER ou SELECT' })
  type!: PieceTypeQuestion['type'];

  /** Obrigatório em `SELECT`; nos outros tipos pode faltar e é descartado. */
  @ValidateIf((o: PieceTypeQuestionDto, value: unknown) => o.type === 'SELECT' || value != null)
  @Transform(trimEach)
  @IsArray({ message: '$property deve ser uma lista' })
  @ArrayMinSize(1, { message: '$property deve ter ao menos 1 opção' })
  @ArrayMaxSize(20, { message: '$property deve ter no máximo 20 opções' })
  @IsString({ each: true, message: '$property deve ter só textos' })
  @IsNotEmpty({ each: true, message: '$property não pode ter opção vazia' })
  @maxChars(80, true)
  options?: string[];

  @StrictBoolean()
  required!: boolean;
}

export class PieceTypeApproverDto implements PieceTypeApprover {
  @IsIn(PIECE_TYPE_APPROVER_TYPES, { message: '$property deve ser REQUESTER, COORDINATION ou USER' })
  type!: PieceTypeApprover['type'];

  /** Obrigatório em `USER`; nos outros tipos pode faltar e é descartado. */
  @ValidateIf((o: PieceTypeApproverDto, value: unknown) => o.type === 'USER' || value != null)
  @IsUUID('all', { message: '$property deve ser o id de um usuário da equipe' })
  userId?: string;
}

/** Campos comuns de criar e editar; `name` fica em cada um porque só no criar é obrigatório. */
class PieceTypeFieldsDto {
  @OptionalText(255)
  description?: string | null;

  @Optional()
  @IntBetween(0, 365)
  minLeadDays?: number;

  @Optional()
  @IsArray({ message: '$property deve ser uma lista' })
  @ArrayMaxSize(6, { message: '$property deve ter no máximo 6 perguntas' })
  @ArrayUnique((q: PieceTypeQuestionDto | undefined) => q?.key, {
    message: '$property não pode repetir a mesma key',
  })
  @ValidateNested({ each: true, message: '$property deve ter só perguntas' })
  @Type(() => PieceTypeQuestionDto)
  extraQuestions?: PieceTypeQuestionDto[];

  @Optional()
  @Transform(trimEach)
  @IsArray({ message: '$property deve ser uma lista' })
  @ArrayMaxSize(30, { message: '$property deve ter no máximo 30 itens' })
  @IsString({ each: true, message: '$property deve ter só textos' })
  @IsNotEmpty({ each: true, message: '$property não pode ter item vazio' })
  @maxChars(255, true)
  defaultChecklist?: string[];

  @Optional()
  @IsArray({ message: '$property deve ser uma lista' })
  @ArrayMaxSize(5, { message: '$property deve ter no máximo 5 aprovadores' })
  @ValidateNested({ each: true, message: '$property deve ter só aprovadores' })
  @Type(() => PieceTypeApproverDto)
  approvalChain?: PieceTypeApproverDto[];

  @Optional()
  @StrictBoolean()
  showInBriefing?: boolean;

  @Optional()
  @StrictBoolean()
  active?: boolean;
}

export class CreatePieceTypeDto extends PieceTypeFieldsDto {
  @RequiredText()
  @maxChars(80)
  name!: string;
}

export class UpdatePieceTypeDto extends PieceTypeFieldsDto {
  @RequiredText({ partial: true })
  @maxChars(80)
  name?: string;
}

/** Corpo de `PUT settings/piece-types/order`: todos os tipos da igreja, na ordem nova. */
export class ReorderPieceTypesDto {
  @IsArray({ message: '$property deve ser uma lista' })
  @ArrayMaxSize(200, { message: '$property deve ter no máximo 200 tipos' })
  @IsUUID('all', { each: true, message: '$property deve ter só ids de tipo de peça' })
  @ArrayUnique({ message: '$property não pode repetir um tipo' })
  ids!: string[];
}

// ---------- fluxo ----------

/** Corpo de `PUT settings/workflow`: campo ausente não muda. */
export class UpdateWorkflowSettingsDto {
  @Optional()
  @StrictBoolean()
  briefingEnabled?: boolean;

  @OptionalText(2000)
  briefingIntro?: string | null;

  @Optional()
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value) ? value.map((v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : v)) : value,
  )
  @IsArray({ message: '$property deve ser uma lista' })
  @ArrayMaxSize(10, { message: '$property deve ter no máximo 10 e-mails' })
  @IsEmail({}, { each: true, message: '$property deve ter só e-mails válidos' })
  @maxChars(255, true)
  @ArrayUnique({ message: '$property não pode repetir e-mail' })
  notifyEmails?: string[];

  @Optional()
  @IntBetween(1, 30)
  approvalDueDays?: number;

  @Optional()
  @IntBetween(1, 20)
  maxRoundsBeforeAlert?: number;
}
