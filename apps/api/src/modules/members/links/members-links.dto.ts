import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsUUID } from 'class-validator';
import { PageQueryDto } from '../../../common/pagination';

const empty = ({ value }: { value: unknown }) => (value === '' ? undefined : value);

export class ListLinksQueryDto extends PageQueryDto {
  @IsOptional()
  @Transform(empty)
  @IsIn(['PENDING', 'ACCEPTED', 'REJECTED'])
  status?: 'PENDING' | 'ACCEPTED' | 'REJECTED';

  @IsOptional()
  @Transform(empty)
  @IsIn(['CPF', 'LEGACY_USER', 'EMAIL_NAME'])
  matchBy?: 'CPF' | 'LEGACY_USER' | 'EMAIL_NAME';

  @IsOptional()
  @Transform(empty)
  @IsIn(['PAYER_PROFILE', 'EVENT_REGISTRATION'])
  sourceType?: 'PAYER_PROFILE' | 'EVENT_REGISTRATION';
}

export class AcceptBatchDto {
  /** Aceita só as pendentes deste tipo (CPF ou usuário legado). Nunca e-mail + nome. */
  @IsIn(['CPF', 'LEGACY_USER'])
  matchBy!: 'CPF' | 'LEGACY_USER';

  @IsOptional()
  @IsIn(['PAYER_PROFILE', 'EVENT_REGISTRATION'])
  sourceType?: 'PAYER_PROFILE' | 'EVENT_REGISTRATION';
}

export class CreateFromPayersDto {
  /** Sem a lista, vale para todos os pagadores sem ficha. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  payerIds?: string[];
}
