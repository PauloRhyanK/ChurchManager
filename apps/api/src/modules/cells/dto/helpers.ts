import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export const trimOrNull = ({ value }: { value: unknown }) => {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'string') return value;
  const s = value.trim();
  return s === '' ? null : s;
};

export const emptyToUndefined = ({ value }: { value: unknown }) => (value === '' || value === null ? undefined : value);

/** Texto opcional: aparado; vazio vira `null` (limpa o campo). */
export function OptionalText(max: number) {
  return applyDecorators(IsOptional(), Transform(trimOrNull), IsString(), MaxLength(max));
}

/** Data sem hora `YYYY-MM-DD`; vazio vira `null`. */
export function OptionalDay() {
  return applyDecorators(
    IsOptional(),
    Transform(trimOrNull),
    IsString(),
    Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Informe a data no formato AAAA-MM-DD.' }),
  );
}

export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
