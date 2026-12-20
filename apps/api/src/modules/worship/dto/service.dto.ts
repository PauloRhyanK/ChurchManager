import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  registerDecorator,
} from 'class-validator';
import { RequiredText } from '../../church/dto/field-decorators';
import { actionsProblem } from '../actions';

/** PRESENTATION (20/12/2026): momento de apresentação; para horário e duração vale como GENERIC. */
export const MOMENT_KINDS = ['PRE_SERVICE', 'GENERIC', 'WORSHIP', 'SERMON', 'SONG', 'PRESENTATION'] as const;
export type MomentKind = (typeof MOMENT_KINDS)[number];

/**
 * As ações de um momento (docs/api/ponte-acoes.md, seção 1): objetos livres por `tipo`,
 * conferidos pelo módulo `actions.ts` (a única fonte das regras), sem classes aninhadas.
 * `null` passa (desmonta o momento); a ausência é tratada pelo `@IsOptional`.
 */
function IsMomentActions() {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isMomentActions',
      target: object.constructor,
      propertyName,
      validator: {
        validate: (value: unknown) => value === null || actionsProblem(value) === null,
        defaultMessage: (args) => `${args?.property ?? 'actions'}: ${actionsProblem(args?.value) ?? 'ações inválidas'}`,
      },
    });
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CreateServiceDto {
  @Matches(DATE_RE, { message: 'date deve estar no formato AAAA-MM-DD' })
  date!: string;

  @IsOptional()
  @Matches(TIME_RE, { message: 'startTime deve estar no formato HH:MM' })
  startTime?: string;

  @IsOptional()
  @IsUUID()
  templateId?: string;
}

export class UpdateServiceDto {
  @IsOptional()
  @Matches(DATE_RE, { message: 'date deve estar no formato AAAA-MM-DD' })
  date?: string;

  @IsOptional()
  @Matches(TIME_RE, { message: 'startTime deve estar no formato HH:MM' })
  startTime?: string;

  @RequiredText({ partial: true })
  @MaxLength(120)
  name?: string;
}

export class MomentDto {
  @IsOptional()
  @IsUUID()
  id?: string;

  @RequiredText()
  @MaxLength(120)
  name!: string;

  @IsIn(MOMENT_KINDS, { message: 'tipo de momento inválido' })
  kind!: MomentKind;

  @IsInt()
  @Min(1)
  @Max(600)
  durationMinutes!: number;

  /** Só em SONG: a música do item; sem ela, o item é um espaço reservado. */
  @IsOptional()
  @IsUUID()
  songId?: string | null;

  /**
   * As ações do momento. Ausente: mantém as que ele já tem (momento novo fica `null`);
   * `null`: desmonta; lista: grava. Tipo `unknown` de propósito: o class-transformer
   * não converte os objetos das ações, quem reconstrói é o `actions.ts`.
   */
  @IsOptional()
  @IsMomentActions()
  actions?: unknown;
}

export class SetMomentsDto {
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => MomentDto)
  moments!: MomentDto[];
}

export class SetSongsDto {
  @IsArray()
  @ArrayMaxSize(60)
  @IsUUID('all', { each: true })
  songIds!: string[];
}

/** Um momento de modelo: sem id, porque o modelo guarda a lista inteira. */
export class TemplateMomentDto {
  @RequiredText()
  @MaxLength(120)
  name!: string;

  @IsIn(MOMENT_KINDS, { message: 'tipo de momento inválido' })
  kind!: MomentKind;

  @IsInt()
  @Min(1)
  @Max(600)
  durationMinutes!: number;

  /** As ações do momento do modelo (lista ou `null`; ausente vale `null`). */
  @IsOptional()
  @IsMomentActions()
  actions?: unknown;
}

/**
 * Criar modelo: a partir de um culto (`fromServiceId`) OU do zero (`moments`,
 * com `startTime` opcional). Mandar os dois, ou nenhum, é recusado no serviço.
 */
export class CreateTemplateDto {
  @RequiredText()
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsUUID()
  fromServiceId?: string;

  @IsOptional()
  @Matches(TIME_RE, { message: 'startTime deve estar no formato HH:MM' })
  startTime?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'o modelo precisa de pelo menos um momento' })
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => TemplateMomentDto)
  moments?: TemplateMomentDto[];
}

export class UpdateTemplateDto {
  @RequiredText({ partial: true })
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Matches(TIME_RE, { message: 'startTime deve estar no formato HH:MM' })
  startTime?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'o modelo precisa de pelo menos um momento' })
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => TemplateMomentDto)
  moments?: TemplateMomentDto[];
}
