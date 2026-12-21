import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, MessageCircle, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, StatusBadge, statusProps } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { MemberSelect } from "@/features/members/shared";
import { getApiErrorMessage } from "@/lib/api";
import { formatDate, formatPhone } from "@/lib/format";
import { cellsApi } from "../shared/cells-api";
import { whatsappLink } from "../shared/helpers";
import { CONSOLIDATION_STAGES, CONSOLIDATION_STATUS, cellKeys, type ConsolidationStatus } from "../shared/types";

const NEXT: Partial<Record<ConsolidationStatus, ConsolidationStatus>> = { DECISION: "TRIAGE", TRIAGE: "ASSIGNED", ASSIGNED: "FOLLOWING", FOLLOWING: "COMPLETED" };

/** Ficha de um item da consolidação: andamento, consolidador e anotações. */
export function ConsolidationDetailSheet({ id, canEdit, canManage, onClose }: { id: string; canEdit: boolean; canManage: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...cellKeys.consolidation, "item", id], queryFn: () => cellsApi.consolidationItem(id) });
  const [consolidator, setConsolidator] = useState<string | null | undefined>(undefined);
  const [note, setNote] = useState("");
  const [interrupting, setInterrupting] = useState(false);
  const [reason, setReason] = useState("");
  const [removing, setRemoving] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: cellKeys.consolidation });
  const move = useMutation({
    mutationFn: (body: { status: ConsolidationStatus; reason?: string | null }) =>
      cellsApi.moveConsolidation(id, { ...body, ...(consolidator !== undefined ? { consolidatorMemberId: consolidator } : {}) }),
    onSuccess: (d) => {
      refresh();
      setConsolidator(undefined);
      setInterrupting(false);
      setReason("");
      toast.success(`Movido para ${CONSOLIDATION_STAGES.find((s) => s.value === d.status)?.label}.`);
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const addNote = useMutation({
    mutationFn: () => cellsApi.addConsolidationNote(id, note.trim()),
    onSuccess: () => {
      refresh();
      setNote("");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const d = q.data;
  const wa = whatsappLink(d?.phoneIsWhatsapp ? d.phone : null);
  const next = d ? NEXT[d.status] : undefined;
  const closed = d?.status === "COMPLETED" || d?.status === "INTERRUPTED";
  const currentConsolidator = consolidator !== undefined ? consolidator : (d?.consolidator?.memberId ?? null);

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{d?.name ?? "Consolidação"}</SheetTitle>
          <SheetDescription>{d ? `Decisão em ${formatDate(d.decisionDate)}${d.cellName ? ` · ${d.cellName}` : ""}` : "Carregando"}</SheetDescription>
        </SheetHeader>
        {!d ? (
          <Skeleton className="mt-4 h-48 w-full" />
        ) : (
          <div className="mt-4 space-y-5">
            <div className="flex flex-wrap items-center gap-3">
              <StatusBadge {...statusProps(CONSOLIDATION_STATUS, d.status)} />
              {d.phone && <span className="text-sm">{formatPhone(d.phone)}</span>}
              {wa && (
                <a href={wa} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-emerald-700 underline-offset-4 hover:underline">
                  <MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp
                </a>
              )}
            </div>
            {d.status === "INTERRUPTED" && d.interruptedReason && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">Interrompida: {d.interruptedReason}</p>}

            {canEdit && (
              <section className="space-y-2" aria-label="Andamento">
                <Label>Consolidador responsável</Label>
                <MemberSelect value={currentConsolidator} onChange={(mid) => setConsolidator(mid)} placeholder="Escolher o consolidador" disabled={closed && !canManage} />
                <div className="flex flex-wrap gap-2 pt-1">
                  {next && (
                    <Button className="gap-2" onClick={() => move.mutate({ status: next })} disabled={move.isPending}>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" /> Passar para {CONSOLIDATION_STAGES.find((s) => s.value === next)?.label.toLowerCase()}
                    </Button>
                  )}
                  {!next && closed && canManage && (
                    <Button variant="outline" onClick={() => move.mutate({ status: "TRIAGE" })} disabled={move.isPending}>
                      Reabrir em triagem
                    </Button>
                  )}
                  {!closed && consolidator !== undefined && (
                    <Button variant="outline" onClick={() => move.mutate({ status: d.status })} disabled={move.isPending}>
                      Salvar consolidador
                    </Button>
                  )}
                  {!closed && (
                    <Button variant="ghost" className="text-destructive" onClick={() => setInterrupting((v) => !v)}>
                      Interromper
                    </Button>
                  )}
                </div>
                {interrupting && (
                  <div className="space-y-2 rounded-md border p-2">
                    <Input placeholder="Motivo" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Motivo de interromper" />
                    <Button size="sm" variant="destructive" disabled={!reason.trim() || move.isPending} onClick={() => move.mutate({ status: "INTERRUPTED", reason: reason.trim() })}>
                      Interromper acompanhamento
                    </Button>
                  </div>
                )}
              </section>
            )}

            <section className="space-y-2" aria-label="Anotações">
              <h3 className="text-sm font-semibold">Anotações</h3>
              {canEdit && (
                <div className="flex gap-2">
                  <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Como foi o contato?" aria-label="Nova anotação" />
                  <Button size="icon" aria-label="Salvar anotação" title="Salvar anotação" disabled={!note.trim() || addNote.isPending} onClick={() => addNote.mutate()}>
                    <Send className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              )}
              {d.notes.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhuma anotação.</p>
              ) : (
                <ul className="space-y-2">
                  {d.notes.map((n) => (
                    <li key={n.id} className="rounded-md bg-muted/50 p-2 text-sm">
                      <p className="whitespace-pre-wrap">{n.text}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {n.author ?? "—"} · {formatDate(n.createdAt, "datetime")}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {canManage && canEdit && (
              <Button variant="ghost" className="gap-2 text-destructive" onClick={() => setRemoving(true)}>
                <Trash2 className="h-4 w-4" aria-hidden="true" /> Excluir item
              </Button>
            )}
          </div>
        )}
        <ConfirmDialog
          open={removing}
          onOpenChange={setRemoving}
          title="Excluir este item?"
          description="O histórico e as anotações dele também serão apagados."
          confirmLabel="Excluir"
          destructive
          onConfirm={async () => {
            await cellsApi.deleteConsolidation(id);
            refresh();
            onClose();
          }}
        />
      </SheetContent>
    </Sheet>
  );
}
