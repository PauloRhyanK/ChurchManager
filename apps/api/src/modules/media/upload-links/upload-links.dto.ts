import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { PageQueryDto } from '../../../common/pagination';
import type { UploadLinkState } from './upload-links.rules';

type RawInput = { obj: Record<string, unknown>; key: string };

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
const trimList = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim() : v)) : value;
const emptyToUndefined = ({ value }: { value: unknown }) => (value === '' ? undefined : value);
/** Valor como veio no JSON: a conversão implícita transformaria `"false"` em `true`. */
const raw = ({ obj, key }: RawInput) => obj[key];
/** Ausente passa; `null` explícito não (o campo não é anulável). */
const defined = (_o: unknown, value: unknown) => value !== undefined;

/** Campos opcionais na criação e na edição. `null` limpa mensagem e validade. */
class UploadLinkOptionsDto {
  @IsOptional()
  @Transform(trimToNull)
  @IsString({ message: 'Mensagem inválida.' })
  @MaxLength(1000, { message: 'A mensagem deve ter até 1.000 caracteres.' })
  message?: string | null;

  @ValidateIf(defined)
  @Transform(raw, { toClassOnly: true })
  @IsBoolean({ message: 'acceptVideo deve ser true ou false.' })
  acceptVideo?: boolean;

  @ValidateIf(defined)
  @IsInt({ message: 'O máximo de arquivos deve ser um número inteiro.' })
  @Min(1, { message: 'O máximo de arquivos vai de 1 a 500.' })
  @Max(500, { message: 'O máximo de arquivos vai de 1 a 500.' })
  maxFilesPerSender?: number;

  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'Validade inválida.' })
  expiresAt?: string | null;

  @ValidateIf(defined)
  @Transform(trimList)
  @IsArray({ message: 'Informe a lista de e-mails avisados.' })
  @ArrayMaxSize(10, { message: 'Use no máximo 10 e-mails avisados.' })
  @ArrayUnique({ message: 'Há e-mails avisados repetidos.' })
  @IsEmail({}, { each: true, message: 'Há um e-mail avisado inválido.' })
  notifyEmails?: string[];
}

/** Parcial; a coleção do link não muda. */
export class UpdateUploadLinkDto extends UploadLinkOptionsDto {
  @ValidateIf(defined)
  @Transform(trim)
  @IsString({ message: 'Informe o título.' })
  @Length(1, 160, { message: 'O título deve ter de 1 a 160 caracteres.' })
  title?: string;

  @ValidateIf(defined)
  @Transform(trim)
  @IsString({ message: 'Informe o texto do aceite.' })
  @Length(1, 4000, { message: 'O texto do aceite deve ter de 1 a 4.000 caracteres.' })
  consentText?: string;
}

export class CreateUploadLinkDto extends UploadLinkOptionsDto {
  @IsUUID('all', { message: 'Escolha a coleção.' })
  collectionId!: string;

  @Transform(trim)
  @IsString({ message: 'Informe o título.' })
  @Length(1, 160, { message: 'O título deve ter de 1 a 160 caracteres.' })
  title!: string;

  @Transform(trim)
  @IsString({ message: 'Informe o texto do aceite.' })
  @Length(1, 4000, { message: 'O texto do aceite deve ter de 1 a 4.000 caracteres.' })
  consentText!: string;
}

export class ListUploadLinksQueryDto extends PageQueryDto {
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUUID('all', { message: 'Coleção inválida.' })
  collectionId?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(['ACTIVE', 'EXPIRED', 'REVOKED'], { message: 'Situação inválida.' })
  state?: UploadLinkState;
}

/** Um link nas respostas do painel (especificação, seção 4.1). */
export interface UploadLinkDto {
  id: string;
  title: string;
  message: string | null;
  collection: { id: string; name: string };
  consentText: string;
  acceptVideo: boolean;
  maxFilesPerSender: number;
  expiresAt: string | null;
  revokedAt: string | null;
  state: UploadLinkState;
  notifyEmails: string[];
  url: string;
  counts: { batches: number; files: number; inReview: number };
  createdBy: { id: string; name: string } | null;
  createdAt: string;
}
