import { AlertCircle, ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Loader2, X } from "lucide-react";
import { useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getApiErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { EmptyState, type EmptyStateProps } from "./EmptyState";
import { IconButton } from "./IconButton";
import { PAGE_LIMIT_OPTIONS, type Paged, type SortState } from "./use-paged-query";

export interface DataTableColumn<T> {
  /** Identificador da coluna; também é a chave de ordenação se `sortKey` faltar. */
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Ordenação no servidor por esta coluna. */
  sortable?: boolean;
  sortKey?: string;
  align?: "left" | "center" | "right";
  /** Classe do cabeçalho e das células (largura, quebra de linha...). */
  className?: string;
  /** Some no celular (tabela e cartão). */
  hideOnMobile?: boolean;
  /** No cartão do celular, vira o título. Padrão: a primeira coluna. */
  primary?: boolean;
}

export interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  /** Página do servidor (`{ items, page, limit, total }`) ou lista local, sem paginação. */
  data: Paged<T> | T[] | undefined;
  rowKey: (row: T) => string;
  isLoading?: boolean;
  /** Recarregando com dados antigos na tela (troca de página/filtro). */
  isFetching?: boolean;
  error?: unknown;
  onRetry?: () => void;
  /** Texto ou bloco de vazio. */
  empty?: Partial<EmptyStateProps>;
  onPageChange?: (page: number) => void;
  onLimitChange?: (limit: number) => void;
  sort?: SortState | null;
  onSortChange?: (sort: SortState | null) => void;
  /** Liga a seleção de linhas (caixas de marcar). */
  selectable?: boolean;
  /** Seleção controlada; sem ela, a tabela guarda a própria. */
  selectedKeys?: string[];
  onSelectionChange?: (keys: string[]) => void;
  /** Ações da barra que aparece com linhas marcadas. */
  bulkActions?: (selectedKeys: string[], clearSelection: () => void) => ReactNode;
  /** A linha inteira vira link. */
  rowHref?: (row: T) => string;
  onRowClick?: (row: T) => void;
  /** Cartão próprio para o celular; sem ele, o cartão sai das colunas. */
  mobileCard?: (row: T) => ReactNode;
  /** Linhas de esqueleto no carregando. Padrão: 5. */
  skeletonRows?: number;
  className?: string;
}

function isInteractiveTarget(event: MouseEvent) {
  return (event.target as HTMLElement).closest("a,button,input,label,[role=checkbox],[data-row-ignore]") !== null;
}

const alignClass = { left: "text-left", center: "text-center", right: "text-right" } as const;

/**
 * Tabela padrão dos módulos. No computador é tabela; no celular cada linha vira um cartão.
 * Carregando, erro e vazio são estados distintos. Ordenação e paginação são do servidor.
 */
export function DataTable<T>({
  columns,
  data,
  rowKey,
  isLoading,
  isFetching,
  error,
  onRetry,
  empty,
  onPageChange,
  onLimitChange,
  sort,
  onSortChange,
  selectable,
  selectedKeys: selectedProp,
  onSelectionChange,
  bulkActions,
  rowHref,
  onRowClick,
  mobileCard,
  skeletonRows = 5,
  className,
}: DataTableProps<T>) {
  const navigate = useNavigate();
  const [selectedState, setSelectedState] = useState<string[]>([]);
  const selected = selectedProp ?? selectedState;
  const setSelected = (keys: string[]) => {
    if (!selectedProp) setSelectedState(keys);
    onSelectionChange?.(keys);
  };

  const paged = data && !Array.isArray(data) ? data : undefined;
  const rows = useMemo(() => (Array.isArray(data) ? data : (data?.items ?? [])), [data]);
  const pageKeys = rows.map(rowKey);
  const allOnPage = pageKeys.length > 0 && pageKeys.every((k) => selected.includes(k));
  const someOnPage = pageKeys.some((k) => selected.includes(k));
  const clickable = Boolean(rowHref || onRowClick);
  const primary = columns.find((c) => c.primary) ?? columns[0];
  const secondary = columns.filter((c) => c !== primary && !c.hideOnMobile);

  function toggleRow(key: string, checked: boolean) {
    setSelected(checked ? [...selected, key] : selected.filter((k) => k !== key));
  }
  function togglePage(checked: boolean) {
    setSelected(checked ? [...new Set([...selected, ...pageKeys])] : selected.filter((k) => !pageKeys.includes(k)));
  }
  function activate(row: T, event: MouseEvent) {
    if (isInteractiveTarget(event)) return;
    if (onRowClick) onRowClick(row);
    else if (rowHref) navigate(rowHref(row));
  }
  function toggleSort(column: DataTableColumn<T>) {
    if (!onSortChange) return;
    const key = column.sortKey ?? column.id;
    if (sort?.key !== key) onSortChange({ key, order: "asc" });
    else if (sort.order === "asc") onSortChange({ key, order: "desc" });
    else onSortChange(null);
  }

  if (error && rows.length === 0) {
    return (
      <Alert variant="destructive" className={className}>
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>Não foi possível carregar os dados</AlertTitle>
        <AlertDescription className="space-y-3">
          <p>{getApiErrorMessage(error)}</p>
          {onRetry && (
            <Button type="button" size="sm" variant="outline" disabled={isFetching} onClick={onRetry}>
              {isFetching && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Tentar novamente
            </Button>
          )}
        </AlertDescription>
      </Alert>
    );
  }

  if (!isLoading && rows.length === 0) {
    return (
      <div className={className}>
        <EmptyState title={empty?.title ?? "Nada por aqui ainda"} {...empty} />
      </div>
    );
  }

  const selectionBar = selectable && selected.length > 0 && (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/20 bg-primary/5 px-3 py-2">
      <span className="text-sm font-medium">
        {selected.length} {selected.length === 1 ? "selecionado" : "selecionados"}
      </span>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {bulkActions?.(selected, () => setSelected([]))}
        <IconButton icon={X} label="Limpar seleção" onClick={() => setSelected([])} />
      </div>
    </div>
  );

  return (
    <div className={cn("space-y-3", className)}>
      {selectionBar}

      <div
        className={cn("transition-opacity", isFetching && !isLoading && "opacity-60")}
        aria-busy={isLoading || isFetching}
      >
        {/* Computador e tablet: tabela. */}
        <div className="hidden overflow-hidden rounded-xl border bg-card sm:block">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {selectable && (
                  <TableHead className="w-10">
                    <Checkbox
                      aria-label="Selecionar todos desta página"
                      checked={allOnPage ? true : someOnPage ? "indeterminate" : false}
                      onCheckedChange={(v) => togglePage(v === true)}
                    />
                  </TableHead>
                )}
                {columns.map((column) => {
                  const key = column.sortKey ?? column.id;
                  const active = sort?.key === key;
                  const SortIcon = !active ? ArrowUpDown : sort?.order === "asc" ? ArrowUp : ArrowDown;
                  return (
                    <TableHead
                      key={column.id}
                      className={cn(
                        alignClass[column.align ?? "left"],
                        column.hideOnMobile && "hidden md:table-cell",
                        column.className,
                      )}
                      aria-sort={active ? (sort?.order === "asc" ? "ascending" : "descending") : undefined}
                    >
                      {column.sortable && onSortChange ? (
                        <button
                          type="button"
                          onClick={() => toggleSort(column)}
                          className={cn(
                            "-mx-2 inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-muted hover:text-foreground",
                            active && "text-foreground",
                          )}
                        >
                          {column.header}
                          <SortIcon className={cn("h-3.5 w-3.5", !active && "opacity-40")} aria-hidden="true" />
                        </button>
                      ) : (
                        column.header
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading
                ? Array.from({ length: skeletonRows }, (_, i) => (
                    <TableRow key={`skeleton-${i}`} className="hover:bg-transparent">
                      {selectable && <TableCell />}
                      {columns.map((column) => (
                        <TableCell key={column.id} className={cn(column.hideOnMobile && "hidden md:table-cell")}>
                          <Skeleton className="h-4 w-full max-w-[12rem]" />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                : rows.map((row) => {
                    const key = rowKey(row);
                    const isSelected = selected.includes(key);
                    return (
                      <TableRow
                        key={key}
                        data-state={isSelected ? "selected" : undefined}
                        className={cn(clickable && "cursor-pointer")}
                        onClick={clickable ? (e) => activate(row, e) : undefined}
                      >
                        {selectable && (
                          <TableCell className="w-10">
                            <Checkbox
                              aria-label="Selecionar linha"
                              checked={isSelected}
                              onCheckedChange={(v) => toggleRow(key, v === true)}
                            />
                          </TableCell>
                        )}
                        {columns.map((column) => (
                          <TableCell
                            key={column.id}
                            className={cn(
                              alignClass[column.align ?? "left"],
                              column.align === "right" && "tabular-nums",
                              column.hideOnMobile && "hidden md:table-cell",
                              column.className,
                            )}
                          >
                            {column.cell(row)}
                          </TableCell>
                        ))}
                      </TableRow>
                    );
                  })}
            </TableBody>
          </Table>
        </div>

        {/* Celular: um cartão por linha. */}
        <ul className="space-y-2 sm:hidden">
          {isLoading
            ? Array.from({ length: Math.min(skeletonRows, 4) }, (_, i) => (
                <li key={`skeleton-${i}`} className="space-y-2 rounded-xl border bg-card p-4">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/2" />
                </li>
              ))
            : rows.map((row) => {
                const key = rowKey(row);
                const isSelected = selected.includes(key);
                return (
                  <li
                    key={key}
                    className={cn(
                      "flex gap-3 rounded-xl border bg-card p-4",
                      isSelected && "border-primary/40 bg-primary/5",
                      clickable && "cursor-pointer active:bg-accent/40",
                    )}
                    onClick={clickable ? (e) => activate(row, e) : undefined}
                  >
                    {selectable && (
                      <Checkbox
                        className="mt-0.5"
                        aria-label="Selecionar linha"
                        checked={isSelected}
                        onCheckedChange={(v) => toggleRow(key, v === true)}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      {mobileCard ? (
                        mobileCard(row)
                      ) : (
                        <>
                          <div className="font-medium">{primary.cell(row)}</div>
                          {secondary.length > 0 && (
                            <dl className="mt-2 grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
                              {secondary.map((column) => (
                                <div key={column.id} className="contents">
                                  <dt className="text-muted-foreground">{column.header}</dt>
                                  <dd className="min-w-0 text-right">{column.cell(row)}</dd>
                                </div>
                              ))}
                            </dl>
                          )}
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
        </ul>
      </div>

      {paged && onPageChange && (
        <Pagination
          page={paged.page}
          limit={paged.limit}
          total={paged.total}
          onPageChange={onPageChange}
          onLimitChange={onLimitChange}
        />
      )}
    </div>
  );
}

interface PaginationProps {
  page: number;
  limit: number;
  total: number;
  onPageChange: (page: number) => void;
  onLimitChange?: (limit: number) => void;
}

function Pagination({ page, limit, total, onPageChange, onLimitChange }: PaginationProps) {
  const pages = Math.max(1, Math.ceil(total / limit));
  const first = total === 0 ? 0 : (page - 1) * limit + 1;
  const last = Math.min(total, page * limit);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
      <span className="tabular-nums">
        {first}–{last} de {total}
      </span>
      <div className="flex items-center gap-2">
        {onLimitChange && (
          <Select value={String(limit)} onValueChange={(v) => onLimitChange(Number(v))}>
            <SelectTrigger className="h-9 w-[4.5rem]" aria-label="Itens por página">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAGE_LIMIT_OPTIONS.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <IconButton
          icon={ChevronLeft}
          label="Página anterior"
          variant="outline"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        />
        <span className="min-w-[3.5rem] text-center tabular-nums">
          {page} / {pages}
        </span>
        <IconButton
          icon={ChevronRight}
          label="Próxima página"
          variant="outline"
          disabled={page >= pages}
          onClick={() => onPageChange(page + 1)}
        />
      </div>
    </div>
  );
}
