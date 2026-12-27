import { applyDecorators } from '@nestjs/common';
import { MediaChannel } from '@prisma/client';
import { Transform } from 'class-transformer';
import { ArrayUnique, IsArray, IsEnum, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import { RequiredText, StrictBoolean } from '../../../church/dto/field-decorators';
import { IsDay } from '../../../ledger/core/dto/day.validator';

/** Teto técnico da descrição: a coluna é `Text`. */
const DESCRIPTION_MAX = 10_000;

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
