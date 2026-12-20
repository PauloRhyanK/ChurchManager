import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const trimOrNull = ({ value }: { value: unknown }) => {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'string') return value;
  const s = value.trim();
  return s === '' ? null : s;
};

/** Texto opcional: aparado; vazio vira `null` (limpa o campo). */
export function OptionalText(max: number) {
  return applyDecorators(IsOptional(), Transform(trimOrNull), IsString(), MaxLength(max));
}

/** Só dígitos (telefone, CEP): qualquer máscara é removida; vazio vira `null`. */
export function OptionalDigits(max: number) {
  return applyDecorators(
    IsOptional(),
    Transform(({ value }: { value: unknown }) => {
      if (typeof value !== 'string') return value;
      const d = value.replace(/\D/g, '');
      return d === '' ? null : d;
    }),
    IsString(),
    MaxLength(max),
  );
}

/** Data sem hora `YYYY-MM-DD`; vazio vira `null`. */
export function OptionalDate() {
  return applyDecorators(
    IsOptional(),
    Transform(trimOrNull),
    IsString(),
    Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Informe a data no formato AAAA-MM-DD.' }),
  );
}

/** Converte `YYYY-MM-DD` em Date (UTC) para colunas `@db.Date`; `undefined` e `null` passam. */
export function toDateOnly(value: string | null | undefined): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
    throw new RangeError(`Data inválida: ${value}`);
  }
  return d;
}

export function dateOnlyToString(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}
