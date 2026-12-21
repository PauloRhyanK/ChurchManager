import { useQuery } from "@tanstack/react-query";
import { MessageCircle, NotebookPen, Plus, Sprout } from "lucide-react";
import { useState } from "react";
import { EmptyState, FilterBar, PageShell, StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { cellsApi } from "../shared/cells-api";
import { whatsappLink } from "../shared/helpers";
import { CONSOLIDATION_STAGES, cellKeys, type ConsolidationItem, type ConsolidationStatus } from "../shared/types";
import { ConsolidationDetailSheet } from "./ConsolidationDetailSheet";
import { NewDecisionSheet } from "./NewDecisionSheet";

function ItemCard({ item, onOpen }: { item: ConsolidationItem; onOpen: () => void }) {
  const wa = whatsappLink(item.phoneIsWhatsapp ? item.phone : null);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full space-y-1 rounded-lg border bg-card p-3 text-left text-sm shadow-sm transition hover:border-primary/50"
    >
      <span className="flex items-start justify-between gap-2">
        <span className="font-medium">{item.name}</span>
        {wa && (
          <a href={wa} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} aria-label={`WhatsApp de ${item.name}`} title="Chamar no WhatsApp" className="text-emerald-600">
            <MessageCircle className="h-4 w-4" aria-hidden="true" />
          </a>
        )}
      </span>
      <span className="block text-xs text-muted-foreground">
        {formatDate(item.decisionDate)}
        {item.cellName ? ` · ${item.cellName}` : item.source ? ` · ${item.source}` : ""}
      </span>
      {item.consolidator && <span className="block text-xs">Consolidador: {item.consolidator.name}</span>}
      {item.status === "INTERRUPTED" && item.interruptedReason && <span className="block text-xs text-destructive">{item.interruptedReason}</span>}
      {item.notesCount > 0 && (
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <NotebookPen className="h-3 w-3" aria-hidden="true" /> {item.notesCount}
        </span>
      )}
    </button>
  );
}

/** `/celulas/consolidacao`: quadro por estágio das decisões por Cristo. */
export default function ConsolidationPage() {
  const { can } = usePermissions();
  const canEdit = can("CELLS", "EDIT");
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState<ConsolidationStatus>("DECISION");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: [...cellKeys.consolidation, search], queryFn: () => cellsApi.consolidation({ q: search || undefined }) });
  const items = q.data?.items ?? [];
  const by = (s: ConsolidationStatus) => items.filter((i) => i.status === s);

  return (
    <PageShell
      title="Consolidação"
      description="Das decisões por Cristo ao acompanhamento de cada pessoa."
      icon={Sprout}
      actions={
        canEdit && (
          <Button className="gap-2" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nova decisão
          </Button>
        )
      }
    >
      <FilterBar search={{ value: search, onChange: setSearch, placeholder: "Buscar pessoa" }} hasActiveFilters={!!search} onClear={() => setSearch("")} />
      {q.isLoading ? (
        <Skeleton className="mt-4 h-64 w-full" />
      ) : q.isError ? (
        <EmptyState title="Não foi possível carregar" description={getApiErrorMessage(q.error)} icon={Sprout} action={<Button onClick={() => void q.refetch()}>Tentar de novo</Button>} />
      ) : items.length === 0 && !search ? (
        <EmptyState title="Nenhuma decisão ainda" description="As decisões por Cristo lançadas na frequência das células aparecem aqui." icon={Sprout} />
      ) : (
        <>
          {/* Celular e tablet: um estágio por vez */}
          <div className="mt-4 space-y-3 lg:hidden">
            <div className="flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="Estágios">
              {CONSOLIDATION_STAGES.map((s) => (
                <button
                  key={s.value}
                  role="tab"
                  aria-selected={stage === s.value}
                  onClick={() => setStage(s.value)}
                  title={s.hint}
                  className={cn("shrink-0 rounded-full border px-3 py-1.5 text-sm", stage === s.value ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}
                >
                  {s.label} <span className="opacity-70">{by(s.value).length}</span>
                </button>
              ))}
            </div>
            <div className="space-y-2">
              {by(stage).length === 0 ? <EmptyState title="Ninguém neste estágio" compact /> : by(stage).map((i) => <ItemCard key={i.id} item={i} onOpen={() => setOpenId(i.id)} />)}
            </div>
          </div>
          {/* Computador: quadro */}
          <div className="mt-4 hidden gap-3 overflow-x-auto pb-2 lg:flex">
            {CONSOLIDATION_STAGES.map((s) => (
              <section key={s.value} className="w-60 shrink-0 space-y-2 rounded-xl bg-muted/40 p-2" aria-label={s.label}>
                <header className="flex items-center justify-between px-1" title={s.hint}>
                  <StatusBadge label={s.label} tone={s.tone} />
                  <span className="text-xs text-muted-foreground">{by(s.value).length}</span>
                </header>
                {by(s.value).map((i) => (
                  <ItemCard key={i.id} item={i} onOpen={() => setOpenId(i.id)} />
                ))}
              </section>
            ))}
          </div>
        </>
      )}
      {openId && <ConsolidationDetailSheet id={openId} canEdit={canEdit} onClose={() => setOpenId(null)} canManage={q.data?.canManage ?? false} />}
      {adding && <NewDecisionSheet open={adding} onOpenChange={setAdding} />}
    </PageShell>
  );
}
