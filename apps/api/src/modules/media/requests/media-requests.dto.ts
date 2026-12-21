import { applyDecorators } from '@nestjs/common';
import { MediaChannel, MediaRequestStatus, MediaTaskStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PageQueryDto } from '../../../common/pagination';
import { RequiredText, StrictBoolean } from '../../church/dto/field-decorators';
import { IsDay } from '../../ledger/core/dto/day.validator';
import { REQUEST_LIMITS, normalizePhone } from './request-rules';

/** Corpo do pedido: formulário público (`POST /briefing`) e "Novo pedido" do painel. */

const maxChars = (max: number, each = false) =>
  MaxLength(max, { each, message: `$property deve ter no máximo ${max} caracteres` });

const trimmed = (value: unknown) => (typeof value === 'string' ? value.trim() : value);

/** Texto opcional: aparado; vazio vira `null`. */
function OptionalText(max: number) {
  return applyDecorators(
    IsOptional(),
    Transform(({ value }: { value: unknown }) => {
      const v = trimmed(value);
      return v === '' ? null : v;
    }),
    IsString({ message: '$property deve ser um texto' }),
    maxChars(max),
  );
}

/** Telefone com DDD: máscara e +55 saem; ficam 10 ou 11 dígitos. Vazio vira `null` (só nos opcionais passa). */
function Phone(optional: boolean) {
  return applyDecorators(
    ...(optional ? [IsOptional()] : []),
    Transform(({ value }: { value: unknown }) => {
      if (typeof value !== 'string') return value;
      const digits = normalizePhone(value);
      return digits === '' && optional ? null : digits;
    }),
    IsString({ message: '$property deve ser um texto' }),
    Matches(/^\d{10,11}$/, { message: '$property deve ter DDD e número, com 10 ou 11 dígitos' }),
  );
}

/** E-mail opcional, aparado e em minúsculas; vazio vira `null`. */
function OptionalEmail() {
  return applyDecorators(
    IsOptional(),
    Transform(({ value }: { value: unknown }) => {
      const v = trimmed(value);
      return v === '' ? null : typeof v === 'string' ? v.toLowerCase() : v;
    }),
    IsEmail({}, { message: '$property deve ser um e-mail válido' }),
    maxChars(255),
  );
}

/** `YYYY-MM-DD` existente no calendário (recusa `2026-02-30`). */
const Day = () => IsDay({ message: '$property deve ser uma data válida no formato AAAA-MM-DD' });

const OptionalUuid = () =>
  applyDecorators(IsOptional(), IsUUID('all', { message: '$property deve ser um id válido' }));

export class RequesterDto {
  @RequiredText()
  @maxChars(255)
  name!: string;

  @Phone(false)
  phone!: string;

  @OptionalEmail()
  email?: string | null;
}

/** Quem aprova pelo lado de quem pede. Tudo vazio = o próprio solicitante. */
export class ApproverDto {
  @OptionalText(255)
  name?: string | null;

  @Phone(true)
  phone?: string | null;

  @OptionalEmail()
  email?: string | null;
}

export class RequestItemDto {
  @IsUUID('all', { message: '$property deve ser o id de um tipo de peça' })
  pieceTypeId!: string;

  @IsInt({ message: '$property deve ser um número inteiro' })
  @Min(1, { message: '$property deve ser no mínimo 1' })
  @Max(REQUEST_LIMITS.maxQuantity, { message: `$property deve ser no máximo ${REQUEST_LIMITS.maxQuantity}` })
  quantity!: number;

  /** `{ [key]: valor }`; conferido contra as perguntas do tipo pelo serviço. */
  @IsOptional()
  @IsObject({ message: '$property deve ser um objeto' })
  answers?: Record<string, unknown> | null;

  @OptionalText(500)
  notes?: string | null;
}

/** Corpo do pedido sem `formToken`, `attachmentIds` e `website` (só do formulário público). */
export class RequestBodyDto {
  @IsObject({ message: '$property deve ser um objeto' })
  @ValidateNested()
  @Type(() => RequesterDto)
  requester!: RequesterDto;

  /** Exatamente um entre `ministryId` e `ministryOther` (conferido pelo serviço). */
  @OptionalUuid()
  ministryId?: string | null;

  @OptionalText(120)
  ministryOther?: string | null;

  @OptionalUuid()
  eventId?: string | null;

  @RequiredText()
  @maxChars(160)
  title!: string;

  @RequiredText()
  @maxChars(2000)
  objective!: string;

  @OptionalText(255)
  audience?: string | null;

  @OptionalText(2000)
  mandatoryText?: string | null;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (Array.isArray(value) ? value.map(trimmed) : value))
  @IsArray({ message: '$property deve ser uma lista' })
  @ArrayMaxSize(REQUEST_LIMITS.maxReferenceLinks, {
    message: `$property deve ter no máximo ${REQUEST_LIMITS.maxReferenceLinks} links`,
  })
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { each: true, message: '$property deve ter só links http ou https' },
  )
  @maxChars(500, true)
  referenceLinks?: string[] | null;

  @IsOptional()
  @IsArray({ message: '$property deve ser uma lista' })
  @IsEnum(MediaChannel, { each: true, message: '$property deve ter só canais da lista' })
  @ArrayUnique({ message: '$property não pode repetir canal' })
  channels?: MediaChannel[] | null;

  @IsOptional()
  @Day()
  campaignStartDate?: string | null;

  @Day()
  dueDate!: string;

  @OptionalText(500)
  urgentReason?: string | null;

  @IsOptional()
  @IsObject({ message: '$property deve ser um objeto' })
  @ValidateNested()
  @Type(() => ApproverDto)
  approver?: ApproverDto | null;

  @IsArray({ message: '$property deve ser uma lista' })
  @ArrayMinSize(1, { message: '$property deve ter ao menos 1 peça' })
  @ArrayMaxSize(REQUEST_LIMITS.maxItems, { message: `$property deve ter no máximo ${REQUEST_LIMITS.maxItems} peças` })
  @ValidateNested({ each: true })
  @Type(() => RequestItemDto)
  items!: RequestItemDto[];
}

/** Corpo de `POST /briefing` (formulário público). */
export class SubmitBriefingDto extends RequestBodyDto {
  @IsString({ message: '$property deve ser um texto' })
  @IsNotEmpty({ message: '$property não pode ficar vazio' })
  @maxChars(2000)
  formToken!: string;

  @IsOptional()
  @IsArray({ message: '$property deve ser uma lista' })
  @ArrayMaxSize(REQUEST_LIMITS.maxAttachments, {
    message: `$property deve ter no máximo ${REQUEST_LIMITS.maxAttachments} anexos`,
  })
  @IsUUID('all', { each: true, message: '$property deve ter só ids de anexo' })
  @ArrayUnique({ message: '$property não pode repetir anexo' })
  attachmentIds?: string[] | null;

  /** Campo-armadilha: preenchido = robô (o controller responde 201 sem gravar). */
  @IsOptional()
  @IsString({ message: '$property deve ser um texto' })
  @maxChars(255)
  website?: string | null;
}

/** `formToken` devolvido por `GET /briefing`; sempre no corpo, nunca na URL. */
const FormToken = () =>
  applyDecorators(
    IsString({ message: '$property deve ser um texto' }),
    IsNotEmpty({ message: '$property não pode ficar vazio' }),
    maxChars(2000),
  );

/** Corpo de `POST /briefing/uploads/:assetId/complete`. */
export class FormTokenDto {
  @FormToken()
  formToken!: string;
}

/**
 * Corpo de `POST /briefing/uploads`. O formato sai da extensão de `fileName`; formato e tamanho
 * fora do limite do anexo são conferidos pelo serviço (422), não aqui.
 */
export class BriefingUploadDto extends FormTokenDto {
  @IsString({ message: '$property deve ser um texto' })
  @IsNotEmpty({ message: '$property não pode ficar vazio' })
  @maxChars(255)
  fileName!: string;

  @IsString({ message: '$property deve ser um texto' })
  @maxChars(127)
  @Matches(/^[\w.+-]+\/[\w.+-]+$/, { message: '$property deve ter o formato tipo/subtipo' })
  contentType!: string;

  @IsInt({ message: '$property deve ser um número inteiro' })
  @Min(1, { message: '$property deve ser no mínimo 1' })
  sizeBytes!: number;
}

/** Corpo de `POST /requests/:token/messages`: de 1 a 2.000 caracteres depois de aparar. */
export class MessageDto {
  @RequiredText()
  @maxChars(REQUEST_LIMITS.messageMaxLength)
  body!: string;
}

/**
 * Filtros de `GET /requests`. `urgent` e `status` leem o valor cru da query (`obj[key]`): a
 * conversão implícita do `ValidationPipe` global transformaria `urgent=false` em `true` antes do
 * `@Transform` (e `StrictBoolean` já trata isso). `status` aceita lista separada por vírgula.
 */
export class ListRequestsQueryDto extends PageQueryDto {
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
  @IsEnum(MediaRequestStatus, { each: true, message: '$property deve ter só situações da lista' })
  status?: MediaRequestStatus[];

  @IsOptional()
  @StrictBoolean()
  urgent?: boolean;

  @IsOptional()
  @IsUUID('all', { message: '$property deve ser um id válido' })
  ministryId?: string;

  @IsOptional()
  @Day()
  dueFrom?: string;

  @IsOptional()
  @Day()
  dueTo?: string;
}

/**
 * Corpo de `PATCH /requests/:id`: só estes campos, todos opcionais. Ausente = não mexe; `null` limpa
 * os que aceitam vazio (`campaignStartDate`, `ministryId`, `ministryOther`, `eventId`, `channels`).
 */
export class UpdateRequestDto {
  @RequiredText({ partial: true })
  @maxChars(160)
  title?: string;

  @ValidateIf((_, v) => v !== undefined)
  @Day()
  dueDate?: string;

  @IsOptional()
  @Day()
  campaignStartDate?: string | null;

  @OptionalUuid()
  ministryId?: string | null;

  @OptionalText(120)
  ministryOther?: string | null;

  @OptionalUuid()
  eventId?: string | null;

  @IsOptional()
  @IsArray({ message: '$property deve ser uma lista' })
  @IsEnum(MediaChannel, { each: true, message: '$property deve ter só canais da lista' })
  @ArrayUnique({ message: '$property não pode repetir canal' })
  channels?: MediaChannel[] | null;
}

/** Corpo de `POST /requests/:id/request-info`. */
export class RequestInfoDto {
  @RequiredText()
  @maxChars(REQUEST_LIMITS.messageMaxLength)
  message!: string;
}

/** Corpo de `POST /requests/:id/reject`: o motivo aparece para o solicitante no link. */
export class RejectRequestDto {
  @RequiredText()
  @maxChars(500)
  reason!: string;
}

/** Uma peça do aceite: `create: true` vira demanda; `title`, `assigneeId` e `dueDate` são opcionais. */
export class AcceptItemDto {
  @IsUUID('all', { message: '$property deve ser o id de uma peça do pedido' })
  requestItemId!: string;

  @IsBoolean({ message: '$property deve ser verdadeiro ou falso' })
  create!: boolean;

  @OptionalText(160)
  title?: string | null;

  @OptionalUuid()
  assigneeId?: string | null;

  @IsOptional()
  @Day()
  dueDate?: string | null;
}

/** Corpo de `POST /requests/:id/accept`: de 1 a 8 peças, sem repetir, e uma nota opcional ao solicitante. */
export class AcceptRequestDto {
  @IsArray({ message: '$property deve ser uma lista' })
  @ArrayMinSize(1, { message: '$property deve ter ao menos 1 peça' })
  @ArrayMaxSize(REQUEST_LIMITS.maxItems, { message: `$property deve ter no máximo ${REQUEST_LIMITS.maxItems} peças` })
  @ArrayUnique((item: AcceptItemDto) => item?.requestItemId, { message: '$property não pode repetir a peça' })
  @ValidateNested({ each: true })
  @Type(() => AcceptItemDto)
  items!: AcceptItemDto[];

  @OptionalText(2000)
  note?: string | null;
}

/**
 * Filtros de `GET /tasks`. `status` lê o valor cru da query, como em `ListRequestsQueryDto`
 * (lista separada por vírgula).
 */
export class ListTasksQueryDto extends PageQueryDto {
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

  @IsOptional()
  @IsUUID('all', { message: '$property deve ser um id válido' })
  assigneeId?: string;

  @IsOptional()
  @IsUUID('all', { message: '$property deve ser um id válido' })
  requestId?: string;
}
