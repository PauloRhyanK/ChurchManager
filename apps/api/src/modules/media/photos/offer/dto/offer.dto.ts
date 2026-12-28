import { MediaPhotoPackageStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { Equals, IsBoolean, IsEnum, IsOptional, IsString, Length } from 'class-validator';
import { PageQueryDto } from '../../../../../common/pagination';

export class PublishDto {
  @Equals(true, { message: 'Confirme a publicação.' })
  confirm!: true;
}

export class FreeDto {
  @IsBoolean()
  free!: boolean;
}

export class CourtesyDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(3, 255, { message: 'Informe o motivo da cortesia.' })
  note!: string;
}

export class PackagesQueryDto extends PageQueryDto {
  @IsOptional()
  @IsEnum(MediaPhotoPackageStatus)
  status?: MediaPhotoPackageStatus;
}
