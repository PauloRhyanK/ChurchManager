import { applyDecorators } from '@nestjs/common';
import { MediaTaskStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsArray, IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import { MAX_SEARCH_LENGTH, PageQueryDto } from '../../../../common/pagination';
import { StrictBoolean } from '../../../church/dto/field-decorators';
import { IsDay } from '../../../ledger/core/dto/day.validator';
import { DUE_STATES, type DueState } from '../task-due-state';

const OptionalUuid = () =>
  applyDecorators(IsOptional(), IsUUID('all', { message: '$property deve ser um id válido' }));

/** `me` (o usuário logado) ou o id de alguém da equipe. */
const Assignee = () =>
  applyDecorators(
    ValidateIf((_, v) => v !== undefined && v !== 'me'),
    IsUUID('all', { message: '$property deve ser um id válido' }),
  );

const DueStateFilter = () =>
  applyDecorators(IsOptional(), IsIn(DUE_STATES, { message: '$property deve ser uma situação de prazo da lista' }));

const Day = () => IsDay({ message: '$property deve ser uma data válida no formato AAAA-MM-DD' });

/** Filtros de `GET /tasks/board`. */
export class BoardQueryDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsString({ message: '$property deve ser um texto' })
  @MaxLength(MAX_SEARCH_LENGTH, { message: `$property deve ter no máximo ${MAX_SEARCH_LENGTH} caracteres` })
  q?: string;

  @Assignee()
  assigneeId?: string;

  @OptionalUuid()
  ministryId?: string;

  @OptionalUuid()
  pieceTypeId?: string;

  @IsOptional()
  @StrictBoolean()
  urgent?: boolean;

  @DueStateFilter()
  dueState?: DueState;
}

/** Filtros de `GET /tasks`: os do quadro e mais situação, pedido, canceladas e ordem. */
export class ListTasksQueryDto extends PageQueryDto {
  @Assignee()
  assigneeId?: string;

  @OptionalUuid()
  ministryId?: string;

  @OptionalUuid()
  pieceTypeId?: string;

  @IsOptional()
  @StrictBoolean()
  urgent?: boolean;

  @DueStateFilter()
  dueState?: DueState;

  /** Lista separada por vírgula; lê o valor cru, antes da conversão implícita do `ValidationPipe`. */
  @IsOptional()
  @Transform(({ obj, key }: { obj: Record<string, unknown>; key: string }) => {
    const raw = obj[key];
    return typeof raw === 'string'
      ? raw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : raw;
  })
  @IsArray({ message: '$property deve ser uma lista de situações' })
  @IsEnum(MediaTaskStatus, { each: true, message: '$property deve ter só situações da lista' })
  status?: MediaTaskStatus[];

  @OptionalUuid()
  requestId?: string;

  @IsOptional()
  @StrictBoolean()
  includeCanceled?: boolean;

  @IsOptional()
  @IsIn(['due', 'created', 'number'], { message: '$property deve ser due, created ou number' })
  sort?: 'due' | 'created' | 'number';

  @IsOptional()
  @IsIn(['asc', 'desc'], { message: '$property deve ser asc ou desc' })
  order?: 'asc' | 'desc';
}

/** `GET /tasks/calendar`: até 62 dias, conferidos no serviço. */
export class CalendarQueryDto {
  @Day()
  from!: string;

  @Day()
  to!: string;
}
