import { applyDecorators } from '@nestjs/common';
import { MediaChannel } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { IsHttpUrl, RequiredText, StrictBoolean } from '../../../church/dto/field-decorators';
import { IsDay } from '../../../ledger/core/dto/day.validator';
import { BOARD_COLUMNS, type BoardColumn } from '../task-transitions';

/** Teto técnico da descrição: a coluna é `Text`. */
const DESCRIPTION_MAX = 10_000;
const REASON_MAX = 255;

const maxChars = (max: number) => MaxLength(max, { message: `$property deve ter no máximo ${max} caracteres` });

/** Texto opcional: aparado; vazio vira `null`. */
const OptionalText = (max: number) =>
  applyDecorators(
    IsOptional(),
    Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value)),
    IsString({ message: '$property deve ser um texto' }),
    maxChars(max),
  );

const OptionalUuid = () =>
  applyDecorators(IsOptional(), IsUUID('all', { message: '$property deve ser um id válido' }));

const OptionalDay = () =>
  applyDecorators(IsOptional(), IsDay({ message: '$property deve ser uma data válida no formato AAAA-MM-DD' }));

const Channels = () =>
  applyDecorators(
    IsOptional(),
    IsArray({ message: '$property deve ser uma lista' }),
    IsEnum(MediaChannel, { each: true, message: '$property deve ter só canais da lista' }),
    ArrayUnique({ message: '$property não pode repetir canal' }),
  );

/** Campos comuns de criar e editar: `null` limpa; ausente não mexe. */
class TaskFieldsDto {
  @OptionalText(DESCRIPTION_MAX)
  description?: string | null;

  @OptionalUuid()
  pieceTypeId?: string | null;

  @OptionalUuid()
  assigneeId?: string | null;

  @OptionalDay()
  dueDate?: string | null;

  @OptionalDay()
  publishDate?: string | null;

  @Channels()
  channels?: MediaChannel[] | null;

  @OptionalUuid()
  ministryId?: string | null;

  @OptionalUuid()
  eventId?: string | null;

  @ValidateIf((_, v) => v !== undefined)
  @StrictBoolean()
  urgent?: boolean;
}

/** Corpo de `POST /tasks`. */
export class CreateTaskDto extends TaskFieldsDto {
  @RequiredText()
  @maxChars(160)
  title!: string;
}

/** Corpo de `PATCH /tasks/:id`. Não tem `status`: coluna só muda por `move`, `publish`, `cancel` e `reopen`. */
export class UpdateTaskDto extends TaskFieldsDto {
  @RequiredText({ partial: true })
  @maxChars(160)
  title?: string;
}

/** Corpo de `POST /tasks/:id/move`. */
export class MoveTaskDto {
  @IsIn(BOARD_COLUMNS, { message: '$property deve ser uma coluna do quadro' })
  toStatus!: BoardColumn;

  /** O cartão que fica logo acima; `null` = topo da coluna. */
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all', { message: '$property deve ser o id de uma demanda ou nulo' })
  afterTaskId!: string | null;

  /** Obrigatório só no movimento à força (o serviço confere). */
  @OptionalText(REASON_MAX)
  reason?: string | null;
}

/** Corpo de `POST /tasks/:id/publish`. Sem data, vale agora. */
export class PublishTaskDto {
  @IsOptional()
  @IsISO8601({ strict: true }, { message: '$property deve ser uma data válida' })
  publishedAt?: string | null;

  @OptionalText(500)
  @IsHttpUrl()
  publishedUrl?: string | null;
}

/** Corpo de `POST /tasks/:id/cancel`. */
export class CancelTaskDto {
  @RequiredText()
  @maxChars(REASON_MAX)
  reason!: string;
}

/** Corpo de `POST /tasks/:id/checklist`. */
export class AddChecklistItemDto {
  @RequiredText()
  @maxChars(255)
  text!: string;
}

/** Corpo de `PATCH /tasks/:id/checklist/:itemId`: ausente não mexe. */
export class UpdateChecklistItemDto {
  @RequiredText({ partial: true })
  @maxChars(255)
  text?: string;

  @ValidateIf((_, v) => v !== undefined)
  @StrictBoolean()
  done?: boolean;

  @ValidateIf((_, v) => v !== undefined)
  @IsInt({ message: '$property deve ser um número inteiro' })
  @Min(0, { message: '$property deve ser no mínimo 0' })
  @Max(1_000_000, { message: '$property deve ser no máximo 1000000' })
  sortOrder?: number;
}

/** Corpo de `POST /tasks/:id/assets`. */
export class AddTaskAssetsDto {
  @IsArray({ message: '$property deve ser uma lista' })
  @ArrayMinSize(1, { message: '$property deve ter ao menos 1 arquivo' })
  @ArrayMaxSize(50, { message: '$property deve ter no máximo 50 arquivos' })
  @IsUUID('all', { each: true, message: '$property deve ter só ids de arquivo' })
  assetIds!: string[];
}

/** Corpo de `POST /tasks/:id/comments`. */
export class AddCommentDto {
  @RequiredText()
  @maxChars(4000)
  body!: string;
}
