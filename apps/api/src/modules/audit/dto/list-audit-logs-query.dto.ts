import { IsOptional, IsString, MaxLength } from 'class-validator';
import { PageQueryDto } from '../../../common/pagination';

/** `q` (herdado) procura pelo nome de quem fez a alteração. */
export class ListAuditLogsQueryDto extends PageQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(32)
  module?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  entityType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  entityId?: string;
}
