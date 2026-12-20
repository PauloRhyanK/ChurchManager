import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;
export const MAX_SEARCH_LENGTH = 120;

/**
 * Query string comum das listagens paginadas: `?page=1&limit=20&q=texto`.
 * Cada módulo estende esta classe para acrescentar os próprios filtros.
 */
export class PageQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  limit: number = DEFAULT_PAGE_LIMIT;

  /** Busca livre, já aparada. Texto vazio vira `undefined`. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsString()
  @MaxLength(MAX_SEARCH_LENGTH)
  q?: string;
}

/** Formato de resposta de toda listagem paginada (o mesmo de `financial/cotas-overview.service.ts`). */
export type Paged<T> = {
  items: T[];
  page: number;
  limit: number;
  total: number;
};

type PageParams = { page?: number; limit?: number };

function normalize(params: PageParams): { page: number; limit: number } {
  const page = Number.isFinite(params.page) ? Math.max(1, Math.trunc(params.page as number)) : 1;
  const limit = Number.isFinite(params.limit)
    ? Math.min(MAX_PAGE_LIMIT, Math.max(1, Math.trunc(params.limit as number)))
    : DEFAULT_PAGE_LIMIT;
  return { page, limit };
}

/** `skip`/`take` do Prisma a partir da página pedida. */
export function pageArgs(params: PageParams): { skip: number; take: number } {
  const { page, limit } = normalize(params);
  return { skip: (page - 1) * limit, take: limit };
}

/** Monta a resposta paginada com a página e o limite efetivamente usados. */
export function toPaged<T>(items: T[], total: number, params: PageParams): Paged<T> {
  const { page, limit } = normalize(params);
  return { items, page, limit, total };
}
