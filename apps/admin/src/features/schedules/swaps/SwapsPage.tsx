import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Repeat, UserPlus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState, IconButton, PageShell, StatusBadge, type StatusTone } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { opsApi } from "../shared/ops-api";
import { SCHEDULES_KEY } from "../shared/labels";
import type { SwapItem, SwapState } from "../shared/ops-types";

const STATE: Record<SwapState, { label: string; tone: StatusTone }> = {
  OPEN: { label: "Procurando substituto", tone: "warning" },
  WAITING_APPROVAL: { label: "Aguardando aprovação", tone: "info" },
  ACCEPTED: { label: "Concluída", tone: "success" },
  CANCELLED: { label: "Cancelada", tone: "neutral" },
  EXPIRED: { label: "Expirada", tone: "neutral" },
};
const br = (d: string) => d.split("-").reverse().slice(0, 2).join("/");

function AssignDialog({ swap, onClose, onDone }: { swap: SwapItem | null; onClose: () => void; onDone: () => void }) {
  const cands = useQuery({
    queryKey: [...SCHEDULES_KEY, "swap-cands", swap?.id],
    queryFn: () => opsApi.swapLeaderCandidates(swap!.id),
    enabled: !!swap,
  });
  const assign = useMutation({
    mutationFn: (memberId: string) => opsApi.assignSwap(swap!.id, memberId),
    onSuccess: () => {
      toast.success("Troca concluída.");
      onClose();
      onDone();
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  return (
    <Dialog open={!!swap} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Escolher substituto</DialogTitle>
          <DialogDescription>
            {swap?.roleName} · {swap?.eventName} {swap && br(swap.date)}. Só aparece quem tem a função e está livre.
          </DialogDescription>
        </DialogHeader>
        {cands.isLoading && <Skeleton className="h-24" />}
        {cands.data && cands.data.length === 0 && <p className="text-sm text-muted-foreground">Ninguém disponível para essa vaga.</p>}
        <ul className="max-h-72 space-y-1 overflow-y-auto">
          {(cands.data ?? []).map((c) => (
            <li key={c.memberId}>
              <button
                type="button"
                disabled={assign.isPending}
                onClick={() => assign.mutate(c.memberId)}
                className="flex w-full items-center justify-between rounded-md px-2 py-2 text-left text-sm hover:bg-muted"
              >
                <span>{c.name}</span>
                {c.priority && <span className="text-xs text-muted-foreground">P{c.priority}</span>}
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

export default function SwapsPage() {
  const qc = useQueryClient();
  const canEdit = usePermissions().can("SCHEDULES", "EDIT");
  const [view, setView] = useState("open");
  const [assigning, setAssigning] = useState<SwapItem | null>(null);
  const q = useQuery({ queryKey: [...SCHEDULES_KEY, "swaps", view], queryFn: () => opsApi.swaps(view) });
  const refresh = () => qc.invalidateQueries({ queryKey: SCHEDULES_KEY });
  const approve = useMutation({
    mutationFn: (id: string) => opsApi.approveSwap(id),
    onSuccess: () => {
      toast.success("Troca aprovada.");
      return refresh();
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const decline = useMutation({
    mutationFn: (id: string) => opsApi.declineSwap(id),
    onSuccess: refresh,
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  return (
    <PageShell title="Trocas" icon={Repeat} back={{ to: "/escalas", label: "Escalas" }} description="Pedidos de troca dos voluntários e o histórico.">
      <Tabs value={view} onValueChange={setView}>
        <TabsList>
          <TabsTrigger value="open">Abertas</TabsTrigger>
          <TabsTrigger value="waiting">Aguardando aprovação</TabsTrigger>
          <TabsTrigger value="done">Histórico</TabsTrigger>
        </TabsList>
      </Tabs>
      {q.isLoading && <Skeleton className="h-24" />}
      {q.error && <EmptyState title="Não foi possível carregar" description={getApiErrorMessage(q.error)} />}
      {q.data && q.data.length === 0 && <EmptyState icon={Repeat} title="Nada por aqui" description="Quando alguém pedir troca, aparece nesta lista." />}
      <div className="space-y-2">
        {(q.data ?? []).map((s) => {
          const st = STATE[s.state];
          return (
            <Card key={s.id}>
              <CardContent className="flex flex-wrap items-center gap-3 p-3">
                <div className="min-w-0 flex-1 basis-full sm:basis-0">
                  <p className="truncate text-sm font-medium">
                    {s.eventName} · {br(s.date)} {s.time}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {s.ministryName} · {s.roleName} · <strong>{s.requestedBy}</strong> pediu troca
                    {s.suggested ? ` (sugeriu ${s.suggested})` : ""}
                    {s.replacement ? ` → ${s.replacement}` : ""}
                    {s.reason ? ` · “${s.reason}”` : ""}
                  </p>
                </div>
                <StatusBadge label={st.label} tone={st.tone} />
                {canEdit && s.state === "OPEN" && (
                  <>
                    <IconButton icon={UserPlus} label="Escolher o substituto" onClick={() => setAssigning(s)} />
                    <IconButton icon={X} label="Encerrar o pedido" onClick={() => decline.mutate(s.id)} />
                  </>
                )}
                {canEdit && s.state === "WAITING_APPROVAL" && (
                  <>
                    <Button size="sm" onClick={() => approve.mutate(s.id)} disabled={approve.isPending}>
                      {approve.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : <Check className="mr-1.5 h-4 w-4" aria-hidden="true" />}
                      Aprovar
                    </Button>
                    <IconButton icon={X} label="Não aprovar o substituto" onClick={() => decline.mutate(s.id)} />
                  </>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
      <AssignDialog swap={assigning} onClose={() => setAssigning(null)} onDone={refresh} />
    </PageShell>
  );
}
