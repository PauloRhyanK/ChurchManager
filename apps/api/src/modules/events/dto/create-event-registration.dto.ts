import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { EventFieldValueDto } from './create-event-checkout.dto';

/** Uma pessoa inscrita no mesmo envio: nome e respostas próprios. */
export class EventRegistrationParticipantDto {
  /** Vazio => usa o nome de quem preencheu o formulário. */
  @IsString()
  @MaxLength(255)
  @Transform(({ value }) => String(value ?? '').trim())
  name!: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EventFieldValueDto)
  fieldValues?: EventFieldValueDto[];
}

export class CreateEventRegistrationDto {
  @IsString()
  @MaxLength(255)
  @Transform(({ value }) => String(value ?? '').trim())
  name!: string;

  @IsEmail()
  @MaxLength(255)
  @Transform(({ value }) => String(value ?? '').trim().toLowerCase())
  email!: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  @Transform(({ value }) => {
    const s = String(value ?? '').trim();
    return s === '' ? null : s;
  })
  phone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  @Transform(({ value }) => {
    const s = String(value ?? '').trim();
    return s === '' ? null : s;
  })
  message?: string | null;

  @IsOptional()
  @IsUUID()
  userId?: string | null;

  @IsOptional()
  @IsUUID()
  ticketTypeId?: string | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EventFieldValueDto)
  fieldValues?: EventFieldValueDto[];

  /**
   * Várias pessoas no mesmo envio (ex.: família). Cada uma vira uma inscrição
   * com o e-mail e o telefone de contato e as próprias respostas; `name` e
   * `fieldValues` do topo são ignorados. Ausente => uma inscrição só.
   */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => EventRegistrationParticipantDto)
  participants?: EventRegistrationParticipantDto[];
}
