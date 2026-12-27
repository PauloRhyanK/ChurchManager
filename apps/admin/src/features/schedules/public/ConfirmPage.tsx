import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, Check, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { getApiErrorMessage } from "@/lib/api";
import { publicScaleApi } from "../shared/ops-api";
import { WEEKDAYS } from "../shared/labels";

/**
 * Página pública (sem login, fora do layout do painel): o voluntário confirma ou recusa a escala
 * pelo link do e-mail/WhatsApp. O token na URL só age sobre aquele voluntariado.
 */
export default function PublicScaleConfirmPage() {
  const { token = "" } = useParams();
  const qc = useQueryClient();
  const key = ["public-scale-confirm", token];
  const q = useQuery({ queryKey: key, queryFn: () => publicScaleApi.view(token), retry: false });
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const respond = useMutation({
    mutationFn: (body: { action: "CONFIRM" | "DECLINE"; reason: string | null }) => publicScaleApi.respond(token, body),
    onSuccess: (data) => {
      qc.setQueryData(key, data);
      setDeclining(false);
    },
  });
  const d = q.data;
  const when = d ? `${WEEKDAYS[new Date(`${d.date}T12:00:00`).getDay()]}, ${d.date.split("-").reverse().join("/")} às ${d.time}` : "";

  return (
    <main className="flex min-h-screen items-start justify-center bg-muted/40 px-4 py-10">
      <div className="w-full max-w-md space-y-4 rounded-xl border bg-card p-6 shadow-sm">
        <div className="flex items-center gap-2 text-primary">
          <CalendarCheck className="h-5 w-5" aria-hidden="true" />
          <span className="text-sm font-semibold">{d?.churchName ?? "Escala de voluntários"}</span>
        </div>
        {q.isLoading && <Skeleton className="h-40" />}
        {q.error && (
          <div className="space-y-2 text-center">
            <XCircle className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <p className="font-medium">Link inválido ou expirado</p>
            <p className="text-sm text-muted-foreground">Peça um novo ao líder do seu ministério.</p>
          </div>
        )}
        {d && (
          <>
            <div>
              <p className="text-sm text-muted-foreground">Olá, {d.memberName}! Você foi escalado(a):</p>
              <h1 className="mt-1 text-xl font-semibold">{d.eventName}</h1>
              <p className="text-sm">{when}</p>
              {d.location && <p className="text-sm text-muted-foreground">{d.location}</p>}
            </div>
            <p className="rounded-md bg-muted/60 p-3 text-sm">
              <span className="text-muted-foreground">{d.ministryName}:</span> <strong>{d.roleName}</strong>
              {d.instructions && <span className="mt-1 block text-xs text-muted-foreground">{d.instructions}</span>}
            </p>

            {d.status === "CONFIRMED" && (
              <p className="flex items-center gap-2 text-sm font-medium text-emerald-700">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                Presença confirmada. Obrigado!
              </p>
            )}
            {d.status === "DECLINED" && (
              <p className="flex items-center gap-2 text-sm font-medium text-red-700">
                <XCircle className="h-5 w-5" aria-hidden="true" />
                Você avisou que não poderá ir.
              </p>
            )}
            {d.past && <p className="text-sm text-muted-foreground">Este evento já aconteceu.</p>}
            {d.hint && <p className="text-sm text-muted-foreground">{d.hint}</p>}
            {respond.error && <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(respond.error)}</p>}

            {!declining && (d.canConfirm || d.canDecline) && (
              <div className="flex flex-wrap gap-2">
                {d.canConfirm && (
                  <Button className="flex-1" disabled={respond.isPending} onClick={() => respond.mutate({ action: "CONFIRM", reason: null })}>
                    {respond.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Check className="mr-2 h-4 w-4" aria-hidden="true" />}
                    Confirmar presença
                  </Button>
                )}
                {d.canDecline && (
                  <Button className="flex-1" variant="outline" onClick={() => setDeclining(true)}>
                    <XCircle className="mr-2 h-4 w-4" aria-hidden="true" />
                    Não poderei ir
                  </Button>
                )}
              </div>
            )}
            {declining && (
              <div className="space-y-2">
                <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={255} placeholder="Motivo (opcional)" aria-label="Motivo" />
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setDeclining(false)}>
                    Voltar
                  </Button>
                  <Button className="flex-1" disabled={respond.isPending} onClick={() => respond.mutate({ action: "DECLINE", reason: reason.trim() || null })}>
                    {respond.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                    Confirmar que não posso
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
