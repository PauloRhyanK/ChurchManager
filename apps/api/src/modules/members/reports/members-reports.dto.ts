import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';

const empty = ({ value }: { value: unknown }) => (value === '' ? undefined : value);

export class BirthdaysQueryDto {
  @IsOptional()
  @Transform(empty)
  @IsIn(['today', 'week', 'month'])
  period?: 'today' | 'week' | 'month';

  /** Mês 1–12 (só com `period=month`; padrão: o mês atual). */
  @IsOptional()
  @Transform(({ value }) => (value === '' || value == null ? undefined : Number(value)))
  month?: number;

  @IsOptional()
  @Transform(empty)
  @IsIn(['BIRTH', 'WEDDING', 'BAPTISM'])
  kind?: 'BIRTH' | 'WEDDING' | 'BAPTISM';
}

export class ReportQueryDto {
  @IsOptional()
  @Transform(empty)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Informe a data no formato AAAA-MM-DD.' })
  from?: string;

  @IsOptional()
  @Transform(empty)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Informe a data no formato AAAA-MM-DD.' })
  to?: string;

  @IsOptional()
  @Transform(empty)
  @IsUUID()
  branchId?: string;
}

export class CardsQueryDto {
  /** Ids separados por vírgula. */
  @IsOptional()
  @Transform(empty)
  ids?: string;

  @IsOptional()
  @Transform(empty)
  @IsIn(['VISITOR', 'ATTENDEE', 'MEMBER', 'INACTIVE'])
  status?: string;

  @IsOptional()
  @Transform(empty)
  @IsUUID()
  branchId?: string;
}
