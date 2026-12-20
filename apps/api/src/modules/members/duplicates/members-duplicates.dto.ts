import { Transform } from 'class-transformer';
import { IsIn, IsObject, IsOptional, IsUUID } from 'class-validator';
import { PageQueryDto } from '../../../common/pagination';

export class ListDuplicatesQueryDto extends PageQueryDto {
  @IsOptional()
  @Transform(({ value }) => (value === '' ? undefined : value))
  @IsIn(['PENDING', 'MERGED', 'DISMISSED'])
  status?: 'PENDING' | 'MERGED' | 'DISMISSED';
}

export class MergeDto {
  /** Ficha que continua (A ou B do par). */
  @IsUUID()
  survivorId!: string;

  /** Campo → de qual ficha vem o valor: `survivor` (padrão) ou `other`. */
  @IsOptional()
  @IsObject()
  pick?: Record<string, 'survivor' | 'other'>;
}
