import { MediaFaceEnrollmentSource, MediaFaceEnrollmentStatus, MediaPersonMatchStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_PAGE_LIMIT, MAX_SEARCH_LENGTH, PageQueryDto } from '../../../../../common/pagination';
import { OptionalDate } from '../../../../members/dto/dto-helpers';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const MATCHES_PAGE_SIZE = 50;
const DECIDE_MAX = 100;

// ---------- cadastro do rosto ----------

export class CreateFaceEnrollmentDto {
  @IsUUID()
  memberId!: string;

  @IsIn(['IN_PERSON', 'DOCUMENT'])
  method!: 'IN_PERSON' | 'DOCUMENT';

  /** Só vale quando a ficha não tem data de nascimento. */
  @OptionalDate()
  birthDate?: string | null;
}

export class RevokeFaceEnrollmentDto {
  @Transform(trim)
  @IsString()
  @Length(1, 255, { message: 'Informe o motivo.' })
  reason!: string;
}

export class ListFaceEnrollmentsQueryDto extends PageQueryDto {
  @IsOptional()
  @IsEnum(MediaFaceEnrollmentStatus)
  status?: MediaFaceEnrollmentStatus;

  @IsOptional()
  @IsEnum(MediaFaceEnrollmentSource)
  source?: MediaFaceEnrollmentSource;
}

export class LookupPeopleQueryDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(MAX_SEARCH_LENGTH)
  q: string = '';
}

// ---------- reconhecimento do álbum ----------

export class PurgeRecognitionDto {
  @Equals(true, { message: 'Confirme para apagar o índice.' })
  confirm!: true;
}

// ---------- pessoas e conferência ----------

export class ListMatchesQueryDto extends PageQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  override limit: number = MATCHES_PAGE_SIZE;

  @IsOptional()
  @IsEnum(MediaPersonMatchStatus)
  status: MediaPersonMatchStatus = 'PENDING';

  @IsOptional()
  @IsUUID()
  memberId?: string;
}

export class DecideMatchesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(DECIDE_MAX, { message: `Até ${DECIDE_MAX} respostas por vez.` })
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  ids!: string[];

  @IsIn(['CONFIRM', 'REJECT'])
  decision!: 'CONFIRM' | 'REJECT';
}

export class TagPersonDto {
  @IsUUID()
  memberId!: string;

  @IsOptional()
  @IsUUID()
  faceId?: string;
}

export class RejectEnrollmentDto {
  @Transform(trim)
  @IsString()
  @Length(3, 255, { message: 'Informe o motivo.' })
  reason!: string;
}
