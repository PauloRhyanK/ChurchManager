import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { MediaAssetUsage } from '@prisma/client';
import { PageQueryDto } from '../../../common/pagination';
import { MAX_TAGS_PER_ASSET } from '../library/tag-names';
import { UploadPartDto } from '../upload/dto/complete-upload.dto';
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

// ---------- Recebidos (painel) ----------

export class ListUploadBatchesQueryDto extends PageQueryDto {
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUUID('all', { message: 'Link inválido.' })
  uploadLinkId?: string;

  /** Só `true` liga; lê o valor cru, porque a conversão implícita transformaria `false` em `true`. */
  @IsOptional()
  @Transform(({ obj, key }: RawInput) => obj[key] === 'true', { toClassOnly: true })
  @IsBoolean()
  pending?: boolean;
}

export class ReviewUploadBatchDto {
  @IsIn(['APPROVE', 'REJECT'], { message: 'Decisão inválida.' })
  decision!: 'APPROVE' | 'REJECT';

  @ValidateIf((o: ReviewUploadBatchDto) => o.decision === 'REJECT' || o.reason !== undefined)
  @Transform(trim)
  @IsString({ message: 'Informe o motivo.' })
  @Length(1, 255, { message: 'O motivo deve ter de 1 a 255 caracteres.' })
  reason?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Coleção inválida.' })
  collectionId?: string;

  @IsOptional()
  @IsEnum(MediaAssetUsage, { message: 'Uso inválido.' })
  usage?: MediaAssetUsage;

  @IsOptional()
  @Transform(trimList)
  @IsArray({ message: 'Etiquetas inválidas.' })
  @ArrayMaxSize(MAX_TAGS_PER_ASSET, { message: `Use no máximo ${MAX_TAGS_PER_ASSET} etiquetas.` })
  @IsString({ each: true, message: 'Etiqueta inválida.' })
  @Length(1, 60, { each: true, message: 'A etiqueta deve ter de 1 a 60 caracteres.' })
  tagNames?: string[];
}

/** Um lote nas respostas do painel (especificação, seção 4.1). */
export interface UploadBatchDto {
  id: string;
  link: { id: string; title: string };
  collection: { id: string; name: string };
  senderName: string;
  /** `null` para quem não é da coordenação. */
  senderContact: string | null;
  consentAt: string;
  createdAt: string;
  finishedAt: string | null;
  counts: { uploading: number; processing: number; inReview: number; approved: number; rejected: number; failed: number };
  thumbs: string[];
}

// ---------- página pública (especificação, seção 4.2) ----------

export class CreateBatchDto {
  @Transform(trim)
  @IsString({ message: 'Informe o seu nome.' })
  @Length(2, 255, { message: 'O nome deve ter de 2 a 255 caracteres.' })
  name!: string;

  @IsOptional()
  @Transform(trimToNull)
  @IsString({ message: 'Contato inválido.' })
  @MaxLength(255, { message: 'O contato deve ter até 255 caracteres.' })
  contact?: string | null;

  /** Só o `true` do JSON vale: a conversão implícita aceitaria qualquer texto. */
  @Transform(raw, { toClassOnly: true })
  @Equals(true, { message: 'É preciso aceitar o uso das imagens.' })
  accepted!: boolean;

  /** Campo-armadilha: fica escondido na página, só robô preenche. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  website?: string;
}

/** O `batchToken` vai sempre no corpo, nunca na URL. */
export class BatchTokenDto {
  @IsString({ message: 'Sessão de envio inválida.' })
  @Length(1, 2000, { message: 'Sessão de envio inválida.' })
  batchToken!: string;
}

export class OpenLinkUploadDto extends BatchTokenDto {
  @IsString({ message: 'Informe o nome do arquivo.' })
  @Length(1, 255, { message: 'O nome do arquivo deve ter de 1 a 255 caracteres.' })
  fileName!: string;

  @IsString({ message: 'Tipo de arquivo inválido.' })
  @MaxLength(127, { message: 'Tipo de arquivo inválido.' })
  @Matches(/^[\w.+-]+\/[\w.+-]+$/, { message: 'Tipo de arquivo inválido.' })
  contentType!: string;

  @IsInt({ message: 'Tamanho de arquivo inválido.' })
  @Min(1, { message: 'O arquivo está vazio.' })
  sizeBytes!: number;

  @IsOptional()
  @IsInt({ message: 'Largura inválida.' })
  @Min(1, { message: 'Largura inválida.' })
  @Max(100000, { message: 'Largura inválida.' })
  width?: number | null;

  @IsOptional()
  @IsInt({ message: 'Altura inválida.' })
  @Min(1, { message: 'Altura inválida.' })
  @Max(100000, { message: 'Altura inválida.' })
  height?: number | null;

  @IsOptional()
  @IsInt({ message: 'Duração inválida.' })
  @Min(0, { message: 'Duração inválida.' })
  @Max(1_000_000, { message: 'Duração inválida.' })
  durationSeconds?: number | null;
}

export class LinkUploadPartsDto extends BatchTokenDto {
  @IsArray({ message: 'Partes inválidas.' })
  @ArrayMinSize(1, { message: 'Partes inválidas.' })
  @ArrayMaxSize(50, { message: 'Peça no máximo 50 partes por vez.' })
  @ArrayUnique({ message: 'Partes repetidas.' })
  @IsInt({ each: true, message: 'Partes inválidas.' })
  @Min(1, { each: true, message: 'Partes inválidas.' })
  @Max(10000, { each: true, message: 'Partes inválidas.' })
  numbers!: number[];
}

export class CompleteLinkUploadDto extends BatchTokenDto {
  @IsOptional()
  @IsArray({ message: 'Partes inválidas.' })
  @ArrayMaxSize(10000, { message: 'Partes inválidas.' })
  @ValidateNested({ each: true })
  @Type(() => UploadPartDto)
  parts?: UploadPartDto[];
}

/** `GET /upload-links/:token` da página pública. */
export interface PublicUploadPageDto {
  /** `logoUrl` sempre `null`: não existe logo de igreja no código (D8). */
  church: { name: string; logoUrl: string | null };
  title: string;
  message: string | null;
  consentText: string;
  acceptVideo: boolean;
  maxFiles: number;
  limits: { imageBytes: number; videoBytes: number };
  expiresAt: string | null;
}
