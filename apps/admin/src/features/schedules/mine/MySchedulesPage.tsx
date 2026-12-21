import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CalendarCheck, CalendarOff, Info, Loader2, Repeat, UserX, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { EmptyState, PageShell, StatusBadge, statusProps } from "@/components/kit";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { getApiErrorMessage } from "@/lib/api";
import { opsApi } from "../shared/ops-api";
import { SwapDialog } from "./SwapDialog";
import { AvailabilityGrid } from "../shared/AvailabilityGrid";
import { BlocksEditor } from "../shared/BlocksEditor";
import { schedulesApi } from "../shared/api";
import { SCHEDULES_KEY, VOLUNTEERING_STATUS, WEEKDAYS } from "../shared/labels";
import type { AvailabilityCell, MyScheduleItem } from "../shared/types";

const KEY = [...SCHEDULES_KEY, "mine"];
const br = (d: string) => d.split("-").reverse().join("/");

function ScheduleCard({ item, onConfirm, onDecline, onSwap, busy }: { item: MyScheduleItem; onConfirm: () => void; onDecline: () => void; onSwap: () => void; busy: boolean }) {
  return (
    <Card>
      <CardContent className="space-y-2 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-medium">{item.eventName}</p>
            <p className="text-sm text-muted-foreground">
              {WEEKDAYS[new Date(`${item.date}T12:00:00`).getDay()]}, {br(item.date)} às {item.time}
              {item.location ? ` · ${item.location}` : ""}
            </p>
          </div>
          <StatusBadge {...statusProps(VOLUNTEERING_STATUS, item.status)} />
        </div>
        <p className="text-sm">
          <span className="text-muted-foreground">{item.ministryName}:</span> <strong>{item.roleName}</strong>
        </p>
        {item.instructions && (
          <p className="flex items-start gap-1.5 rounded-md bg-muted/60 p-2 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {item.instructions}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {item.canConfirm && (
            <Button size="sm" onClick={onConfirm} disabled={busy}>
              <Check className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Confirmar
            </Button>
          )}
          {item.canDecline && (
            <Button size="sm" variant="outline" onClick={onDecline} disabled={busy}>
              <X className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Não posso
            </Button>
          )}
          {item.canSwap && (
            <Button size="sm" variant="outline" onClick={onSwap} disabled={busy}>
              <Repeat className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Pedir troca
            </Button>
          )}
          {item.status === "SWAP_REQUESTED" && <span className="text-xs text-muted-foreground">Troca pedida: aguardando substituto.</span>}
          {item.declineHint && <span className="text-xs text-muted-foreground">{item.declineHint}</span>}
        </div>
      </CardContent>
    </Card>
  );
}

export default function MySchedulesPage() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: KEY, queryFn: schedulesApi.mine });
  const [declining, setDeclining] = useState<MyScheduleItem | null>(null);
  const [swapping, setSwapping] = useState<MyScheduleItem | null>(null);
  const incoming = useQuery({ queryKey: [...SCHEDULES_KEY, "mine-swaps"], queryFn: opsApi.mySwaps });
  const acceptSwap = useMutation({
    mutationFn: (id: string) => opsApi.acceptSwap(id),
    onSuccess: (r) => {
      toast.success(r.status === "DONE" ? "Você assumiu a vaga." : "Aceito. Falta o líder aprovar.");
      return refresh();
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const [reason, setReason] = useState("");
  const [avail, setAvail] = useState<AvailabilityCell[] | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: SCHEDULES_KEY });

  const confirm = useMutation({
    mutationFn: (id: string) => schedulesApi.confirm(id),
    onSuccess: () => {
      toast.success("Presença confirmada.");
      return refresh();
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const decline = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => schedulesApi.decline(id, reason.trim() || null),
    onSuccess: () => {
      toast.success("Avisamos o líder.");
      setDeclining(null);
      setReason("");
      return refresh();
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const saveAvail = useMutation({
    mutationFn: (items: AvailabilityCell[]) => schedulesApi.saveMyAvailability(items.map((i) => ({ weekday: i.weekday, period: i.period }))),
    onSuccess: () => {
      toast.success("Disponibilidade salva.");
      setAvail(null);
      return refresh();
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  if (query.isLoading) {
    return (
      <PageShell title="Minhas escalas" icon={CalendarCheck}>
        <Skeleton className="h-40" />
      </PageShell>
    );
  }
  if (query.error) {
    return (
      <PageShell title="Minhas escalas" icon={CalendarCheck}>
        <EmptyState title="Não foi possível carregar" description={getApiErrorMessage(query.error)} />
      </PageShell>
    );
  }
  const data = query.data;
  if (!data?.linked) {
    return (
      <PageShell title="Minhas escalas" icon={CalendarCheck}>
        <EmptyState
          icon={UserX}
          title="Seu usuário ainda não está ligado a uma ficha"
          description="Para ver e confirmar suas escalas, a sua conta precisa estar ligada à sua ficha em Pessoas. Quem cuida de Pessoas abre a ficha, vai em Dados de acesso e escolhe o usuário."
          action={
            <Button asChild variant="outline">
              <Link to="/pessoas">Abrir Pessoas</Link>
            </Button>
          }
        />
      </PageShell>
    );
  }

  const pending = data.items.filter((i) => i.status === "PENDING");
  const others = data.items.filter((i) => i.status !== "PENDING");
  const availability = avail ?? data.availability;

  return (
    <PageShell title="Minhas escalas" icon={CalendarCheck} description={`Olá, ${data.member.name}. Confirme as escalas e avise quando não puder.`}>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_24rem]">
        <div className="min-w-0 space-y-6">
          {(incoming.data?.length ?? 0) > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-medium">Pedidos de troca para você ({incoming.data!.length})</h2>
              {incoming.data!.map((s) => (
                <Card key={s.id}>
                  <CardContent className="flex flex-wrap items-center gap-3 p-4">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{s.eventName}</p>
                      <p className="text-sm text-muted-foreground">
                        {br(s.date)} às {s.time} · {s.roleName} · {s.requestedBy} não pode ir{s.reason ? ` (“${s.reason}”)` : ""}
                      </p>
                    </div>
                    <Button size="sm" onClick={() => acceptSwap.mutate(s.id)} disabled={acceptSwap.isPending}>
                      <Check className="mr-1.5 h-4 w-4" aria-hidden="true" />
                      Assumir a vaga
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </section>
          )}
          {pending.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-medium">Aguardando sua resposta ({pending.length})</h2>
              {pending.map((i) => (
                <ScheduleCard key={i.id} item={i} busy={confirm.isPending} onConfirm={() => confirm.mutate(i.id)} onDecline={() => setDeclining(i)} onSwap={() => setSwapping(i)} />
              ))}
            </section>
          )}
          <section className="space-y-2">
            <h2 className="text-sm font-medium">Próximas escalas</h2>
            {others.length === 0 && pending.length === 0 ? (
              <EmptyState compact icon={CalendarCheck} title="Nenhuma escala por enquanto" description="Quando o líder notificar, ela aparece aqui." />
            ) : (
              others.map((i) => (
                <ScheduleCard key={i.id} item={i} busy={confirm.isPending} onConfirm={() => confirm.mutate(i.id)} onDecline={() => setDeclining(i)} onSwap={() => setSwapping(i)} />
              ))
            )}
          </section>
        </div>

        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Quando posso servir</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <AvailabilityGrid value={availability} onChange={setAvail} />
              {avail && (
                <Button size="sm" onClick={() => saveAvail.mutate(avail)} disabled={saveAvail.isPending}>
                  {saveAvail.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                  Salvar disponibilidade
                </Button>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <CalendarOff className="h-4 w-4" aria-hidden="true" />
                Indisponibilidade
              </CardTitle>
            </CardHeader>
            <CardContent>
              <BlocksEditor
                blocks={data.blocks}
                onAdd={async (b) => {
                  await schedulesApi.addMyBlock(b);
                  toast.success("Data bloqueada.");
                  await refresh();
                }}
                onRemove={async (id) => {
                  await schedulesApi.removeMyBlock(id);
                  await refresh();
                }}
              />
            </CardContent>
          </Card>
        </div>
      </div>

      <SwapDialog item={swapping} onClose={() => setSwapping(null)} onDone={refresh} />
      <AlertDialog open={!!declining} onOpenChange={(o) => !o && setDeclining(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Não vai poder servir?</AlertDialogTitle>
            <AlertDialogDescription>
              {declining?.eventName} · {declining && br(declining.date)}. O líder será avisado para encontrar outra pessoa.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={255} placeholder="Motivo (opcional)" aria-label="Motivo" />
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction onClick={() => declining && decline.mutate({ id: declining.id, reason })}>Confirmar que não posso</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}
