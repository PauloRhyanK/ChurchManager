import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { DateField } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { getApiErrorMessage } from "@/lib/api";
import { mediaSettingsApi, mediaSettingsKeys } from "../settings/api";
import { buildAcceptBody, type AcceptRow } from "./accept-body";
import { mediaRequestsApi } from "./api";
import type { RequestDetail } from "./types";

const SELECT_CLASS =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

interface AcceptSectionProps {
  request: RequestDetail;
  /** Recebe o pedido que a API devolveu (já aceito, com as demandas). */
  onAccepted: (detail: RequestDetail) => void;
  onCancel: () => void;
}

/** Uma linha por peça: marcada vira demanda, com título, responsável e prazo. */
export function AcceptSection({ request, onAccepted, onCancel }: AcceptSectionProps) {
  const team = useQuery({ queryKey: mediaSettingsKeys.team, queryFn: mediaSettingsApi.team });
  const [rows, setRows] = useState<AcceptRow[]>(() =>
    request.items.map((item) => ({
      requestItemId: item.id,
      create: true,
      title: `${item.pieceTypeName} · ${request.title}`,
      assigneeId: "",
      dueDate: request.dueDate,
    })),
  );
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const patch = (index: number, changes: Partial<AcceptRow>) =>
    setRows((list) => list.map((row, n) => (n === index ? { ...row, ...changes } : row)));

  async function confirm() {
    if (!rows.some((r) => r.create)) {
      setError("Marque ao menos uma peça.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      onAccepted(await mediaRequestsApi.accept(request.id, buildAcceptBody(rows, note)));
    } catch (err) {
      setError(getApiErrorMessage(err));
      setPending(false);
    }
  }

  return (
    <section aria-label="Aceitar pedido" className="space-y-4 rounded-lg border bg-muted/30 p-4">
      <p className="text-sm text-muted-foreground">Marque as peças que viram demanda e diga quem faz e até quando.</p>
      {rows.map((row, n) => {
        const item = request.items[n];
        return (
          <div key={row.requestItemId} className="space-y-2 rounded-md border bg-background p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <Checkbox
                aria-label={`Criar demanda: ${item.pieceTypeName}`}
                checked={row.create}
                onCheckedChange={(checked) => patch(n, { create: checked === true })}
              />
              {item.pieceTypeName}
              {item.quantity > 1 ? ` ×${item.quantity}` : ""}
            </label>
            {row.create && (
              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  aria-label={`Título da demanda: ${item.pieceTypeName}`}
                  className="sm:col-span-2"
                  maxLength={160}
                  value={row.title}
                  onChange={(e) => patch(n, { title: e.target.value })}
                />
                <select
                  aria-label={`Responsável: ${item.pieceTypeName}`}
                  className={SELECT_CLASS}
                  value={row.assigneeId}
                  onChange={(e) => patch(n, { assigneeId: e.target.value })}
                >
                  <option value="">Sem responsável</option>
                  {(team.data ?? []).map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </select>
                <DateField
                  aria-label={`Prazo: ${item.pieceTypeName}`}
                  className="sm:w-full"
                  value={row.dueDate}
                  onChange={(dueDate) => patch(n, { dueDate })}
                />
              </div>
            )}
          </div>
        );
      })}
      <Textarea
        aria-label="Nota para o solicitante"
        placeholder="Nota para o solicitante (opcional)"
        maxLength={2000}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="button" disabled={pending} onClick={() => void confirm()}>
          {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          Confirmar aceite
        </Button>
      </div>
    </section>
  );
}
