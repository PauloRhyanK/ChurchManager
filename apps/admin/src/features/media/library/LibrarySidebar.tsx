import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Archive } from "lucide-react";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/kit";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { MEDIA_KIND_LABELS, MEDIA_STATUS, MEDIA_USAGE_LABELS } from "../labels";
import { libraryApi, libraryKeys } from "./api";
import { CollectionTree } from "./CollectionTree";
import { LIBRARY_KINDS, LIBRARY_STATUSES, LIBRARY_USAGES, toFacetParams } from "./filters";
import type { LibraryFilters, LibraryStatus } from "./types";

/** Sem situação na URL, a API mostra só os ativos. */
const DEFAULT_STATUS: LibraryStatus[] = ["ACTIVE"];

export interface LibrarySidebarProps {
  filters: LibraryFilters;
  onChange: (patch: Partial<LibraryFilters>) => void;
  /** Criar e organizar coleções (`MEDIA` `EDIT`). */
  canManage: boolean;
  className?: string;
}

/** Lateral do acervo: tipo, coleções, uso, situação e arquivados, com as contagens da busca atual. */
export function LibrarySidebar({ filters, onChange, canManage, className }: LibrarySidebarProps) {
  const facetParams = toFacetParams(filters);
  const facets = useQuery({
    queryKey: [...libraryKeys.facets, facetParams],
    queryFn: () => libraryApi.facets(filters),
    placeholderData: keepPreviousData,
  }).data;

  /** Liga ou desliga um valor da lista; lista vazia (ou igual ao padrão) sai da URL. */
  const toggle = <T extends string>(list: T[] | undefined, value: T, on: boolean, fallback: T[] = []): T[] | undefined => {
    const base = list ?? fallback;
    const next = on ? [...base.filter((v) => v !== value), value] : base.filter((v) => v !== value);
    const same = next.length === fallback.length && next.every((v) => fallback.includes(v));
    return next.length === 0 || same ? undefined : next;
  };
  const statuses = filters.status ?? DEFAULT_STATUS;

  return (
    <aside aria-label="Filtros do acervo" className={cn("space-y-6", className)}>
      <FacetGroup title="Tipo">
        {LIBRARY_KINDS.map((kind) => (
          <FacetCheck
            key={kind}
            id={`library-kind-${kind}`}
            label={MEDIA_KIND_LABELS[kind]}
            count={facets?.kind[kind]}
            checked={filters.kind?.includes(kind) ?? false}
            onChange={(on) => onChange({ kind: toggle(filters.kind, kind, on) })}
          />
        ))}
      </FacetGroup>

      <CollectionTree
        selectedId={filters.collectionId}
        includeChildren={filters.includeChildren !== false}
        onSelect={(collectionId) => onChange({ collectionId })}
        onIncludeChildrenChange={(value) => onChange({ includeChildren: value ? undefined : false })}
        canManage={canManage}
      />

      <FacetGroup title="Uso">
        {LIBRARY_USAGES.map((usage) => (
          <FacetCheck
            key={usage}
            id={`library-usage-${usage}`}
            label={MEDIA_USAGE_LABELS[usage]}
            count={facets?.usage[usage]}
            checked={filters.usage?.includes(usage) ?? false}
            onChange={(on) => onChange({ usage: toggle(filters.usage, usage, on) })}
          />
        ))}
      </FacetGroup>

      <FacetGroup title="Situação">
        {LIBRARY_STATUSES.map((status) => (
          <FacetCheck
            key={status}
            id={`library-status-${status}`}
            label={MEDIA_STATUS[status].label}
            count={facets?.status[status]}
            highlight={status === "IN_REVIEW"}
            checked={statuses.includes(status)}
            onChange={(on) => onChange({ status: toggle(filters.status, status, on, DEFAULT_STATUS) })}
          />
        ))}
        <div className="flex items-center gap-2 pt-1">
          <Switch
            id="library-archived"
            checked={filters.archived === true}
            onCheckedChange={(on) => onChange({ archived: on ? true : undefined })}
          />
          <Label htmlFor="library-archived" className="flex flex-1 items-center gap-1.5 font-normal">
            <Archive className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Arquivados
          </Label>
          <Count value={facets?.archived} />
        </div>
      </FacetGroup>
    </aside>
  );
}

function FacetGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1 text-sm font-semibold">{title}</legend>
      {children}
    </fieldset>
  );
}

function Count({ value, highlight }: { value: number | undefined; highlight?: boolean }) {
  if (value === undefined) return null;
  if (highlight && value > 0) return <StatusBadge label={value.toLocaleString("pt-BR")} tone="warning" />;
  return <span className="text-xs tabular-nums text-muted-foreground">{value.toLocaleString("pt-BR")}</span>;
}

interface FacetCheckProps {
  id: string;
  label: string;
  count: number | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Contagem em destaque (em moderação). */
  highlight?: boolean;
}

function FacetCheck({ id, label, count, checked, onChange, highlight }: FacetCheckProps) {
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <Label htmlFor={id} className="flex-1 cursor-pointer font-normal">
        {label}
      </Label>
      <Count value={count} highlight={highlight} />
    </div>
  );
}
