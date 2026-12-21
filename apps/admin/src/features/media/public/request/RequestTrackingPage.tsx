import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { ConfirmDialog, StatusBadge, statusProps } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { MEDIA_REQUEST_STATUS } from "../../requests/labels";
import type { TrackingView } from "../../requests/types";
import { apiStatus, publicErrorMessage, publicMediaApi } from "../api";
import { PublicShell } from "../PublicShell";
import { TrackingItemRow } from "./TrackingItemRow";

const MAX_MESSAGE = 2000;

export default function RequestTrackingPage() {
  const { slug = "", token = "" } = useParams();
  const api = useMemo(() => publicMediaApi(slug), [slug]);
  const qc = useQueryClient();
  const key = ["media-public-tracking", slug, token];
  const q = useQuery({ queryKey: key, queryFn: () => api.tracking(token), retry: false });
  const [reply, setReply] = useState("");
  const [replyError, setReplyError] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const send = useMutation({
    mutationFn: (body: string) => api.sendMessage(token, body),
    onSuccess: (view) => {
      qc.setQueryData(key, view);
      setReply("");
      setReplyError(null);
    },
    onError: (err) => setReplyError(publicErrorMessage(err)),
  });

  if (q.isError) {
    return (
      <PublicShell>
        <p role="alert" className="rounded-xl border bg-card p-5 text-sm">
          {apiStatus(q.error) === 404 ? "Pedido não encontrado." : publicErrorMessage(q.error)}
        </p>
      </PublicShell>
    );
  }
  const view: TrackingView | undefined = q.data;
  if (!view) {
    return (
      <PublicShell>
        <p className="text-sm text-muted-foreground">Carregando…</p>
      </PublicShell>
    );
  }

  const trimmed = reply.trim();

  return (
    <PublicShell>
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-lg font-semibold">
            Pedido nº {view.number} · {view.title}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge {...statusProps(MEDIA_REQUEST_STATUS, view.status)} />
          {view.urgent && <StatusBadge label="Urgente" tone="warning" />}
        </div>
        <p className="text-sm text-muted-foreground">Data pedida: {formatDate(view.dueDate)}</p>
        {view.status === "REJECTED" && view.rejectReason && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <p className="font-medium">Motivo da recusa</p>
            <p className="whitespace-pre-line">{view.rejectReason}</p>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-medium">Peças</h2>
        <ul className="space-y-2">
          {view.items.map((item, n) => (
            <TrackingItemRow key={n} item={item} requestStatus={view.status} />
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">Conversa</h2>
        {view.messages.length === 0 && <p className="text-sm text-muted-foreground">Ainda não há mensagens.</p>}
        <ul className="space-y-2">
          {view.messages.map((m, n) => (
            <li
              key={n}
              className={cn(
                "max-w-[90%] rounded-xl border px-3 py-2 text-sm",
                m.author === "TEAM" ? "bg-card" : "ml-auto bg-primary/5",
              )}
            >
              <p className="text-xs text-muted-foreground">
                {m.authorName} · {formatDate(m.createdAt, "datetime")}
              </p>
              <p className="whitespace-pre-line">{m.body}</p>
            </li>
          ))}
        </ul>

        {view.canReply && (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (trimmed && !send.isPending) send.mutate(trimmed);
            }}
          >
            <Label htmlFor="tracking-reply">Sua resposta</Label>
            <Textarea
              id="tracking-reply"
              rows={3}
              maxLength={MAX_MESSAGE}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
            />
            {replyError && (
              <p role="alert" className="text-sm text-destructive">
                {replyError}
              </p>
            )}
            <Button type="submit" disabled={!trimmed || send.isPending}>
              {send.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Enviar resposta
            </Button>
          </form>
        )}
      </section>

      {view.canCancel && (
        <>
          <Button type="button" variant="outline" className="w-full text-destructive" onClick={() => setConfirmCancel(true)}>
            Cancelar pedido
          </Button>
          <ConfirmDialog
            open={confirmCancel}
            onOpenChange={setConfirmCancel}
            title="Cancelar este pedido?"
            description="A equipe deixa de trabalhar nele. Para pedir de novo, será preciso enviar um pedido novo."
            confirmLabel="Cancelar pedido"
            cancelLabel="Voltar"
            destructive
            onConfirm={async () => {
              try {
                qc.setQueryData(key, await api.cancel(token));
              } catch (err) {
                throw new Error(publicErrorMessage(err));
              }
            }}
          />
        </>
      )}
    </PublicShell>
  );
}
