import { applyDecorators } from '@nestjs/common';
import { MediaApprovalDecision } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsNumber,
  IsObject,
  IsOptional,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { RequiredText, StrictBoolean } from '../../../church/dto/field-decorators';
import { OptionalEmail, OptionalText, Phone } from '../../requests/media-requests.dto';
import { UploadFileDto } from '../../upload/dto/begin-upload.dto';

const NOTE_MAX = 2_000;
const REASON_MAX = 255;
export const VERSION_MAX_FILES = 10;
export const ANNOTATION_MAX = 1_000;

const maxChars = (max: number) => MaxLength(max, { message: `$property deve ter no máximo ${max} caracteres` });

/** Como `POST uploads` do acervo, sem tipo nem coleção: o arquivo nasce fora do acervo. */
export class BeginTaskUploadDto extends UploadFileDto {}

export class DeliverableFileInputDto {
  @IsUUID('all', { message: '$property deve ser um id válido' })
  assetId!: string;

  /** "Feed", "Story"… */
  @OptionalText(80)
  label?: string | null;
}

const Files = () =>
  applyDecorators(
    IsArray({ message: '$property deve ser uma lista' }),
    ArrayMinSize(1, { message: 'Envie ao menos 1 arquivo.' }),
    ArrayMaxSize(VERSION_MAX_FILES, { message: `Uma versão tem no máximo ${VERSION_MAX_FILES} arquivos.` }),
    ArrayUnique((f: DeliverableFileInputDto) => f?.assetId, { message: '$property não pode repetir arquivo' }),
    ValidateNested({ each: true }),
    Type(() => DeliverableFileInputDto),
  );

export class CreateDeliverableDto {
  /** O que mudou nesta versão. */
  @OptionalText(NOTE_MAX)
  notes?: string | null;

  @Files()
  files!: DeliverableFileInputDto[];
}

/** Campo ausente não muda. */
export class UpdateDeliverableDto {
  @OptionalText(NOTE_MAX)
  notes?: string | null;

  @IsOptional()
  @Files()
  files?: DeliverableFileInputDto[];
}

export class RequesterApproverDto {
  @RequiredText()
  @maxChars(255)
  name!: string;

  @Phone(true)
  phone?: string | null;

  @OptionalEmail()
  email?: string | null;
}

export class SendDeliverableDto {
  /** Corrige o contato do aprovador externo só neste envio. */
  @IsOptional()
  @IsObject({ message: '$property deve ser um objeto' })
  @ValidateNested()
  @Type(() => RequesterApproverDto)
  requesterApprover?: RequesterApproverDto;
}

export class WithdrawDeliverableDto {
  @OptionalText(REASON_MAX)
  reason?: string | null;
}

const Fraction = () =>
  applyDecorators(
    IsOptional(),
    IsNumber({ allowNaN: false, allowInfinity: false }, { message: '$property deve ser um número' }),
    Min(0, { message: '$property deve ficar entre 0 e 1' }),
    Max(1, { message: '$property deve ficar entre 0 e 1' }),
  );

export class CreateAnnotationDto {
  @IsUUID('all', { message: '$property deve ser um id válido' })
  deliverableFileId!: string;

  @RequiredText()
  @maxChars(ANNOTATION_MAX)
  body!: string;

  /** Ponto na imagem, de 0 a 1 a partir do canto de cima, à esquerda. */
  @Fraction()
  posX?: number;

  @Fraction()
  posY?: number;

  /** Instante do vídeo ou do áudio. */
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: '$property deve ser um número' })
  @Min(0, { message: '$property não pode ser negativo' })
  timeSeconds?: number;
}

export class PublicDecisionDto {
  @IsEnum(MediaApprovalDecision, { message: '$property deve ser uma resposta da lista' })
  decision!: MediaApprovalDecision;

  @OptionalText(NOTE_MAX)
  note?: string | null;
}

export class DecisionDto extends PublicDecisionDto {
  /** Resposta dada pela coordenação no lugar do aprovador externo. */
  @IsOptional()
  @StrictBoolean()
  onBehalf?: boolean;
}

export class SkipStepDto {
  @RequiredText()
  @maxChars(REASON_MAX)
  reason!: string;
}

/** Campo ausente mantém o contato que está na etapa. */
export class ResendLinkDto {
  @OptionalText(255)
  name?: string | null;

  @Phone(true)
  phone?: string | null;

  @OptionalEmail()
  email?: string | null;
}
