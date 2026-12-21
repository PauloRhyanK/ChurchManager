import { Loader2 } from "lucide-react";
import { useState } from "react";
import { DateField } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getApiErrorMessage } from "@/lib/api";
import { MEDIA_CHANNEL_LABELS } from "./labels";
import { mediaRequestsApi, type UpdateRequestBody } from "./api";
import type { BriefingConfig, MediaChannel, RequestDetail } from "./types";

const SELECT_CLASS =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const OTHER = "__other__";

interface EditRequestSectionProps {
  request: RequestDetail;
  config: BriefingConfig | undefined;
  onSaved: (detail: RequestDetail) => void;
  onCancel: () => void;
}

/** "Corrigir": título, datas, ministério, evento e canais de um pedido ainda em triagem. */
export function EditRequestSection({ request, config, onSaved, onCancel }: EditRequestSectionProps) {
  const [title, setTitle] = useState(request.title);
  const [dueDate, setDueDate] = useState(request.dueDate);
  const [campaignStartDate, setCampaignStartDate] = useState(request.campaignStartDate ?? "");
  const [ministry, setMinistry] = useState(request.ministryId ?? (request.ministryOther ? OTHER : ""));
  const [ministryOther, setMinistryOther] = useState(request.ministryOther ?? "");
  const [eventId, setEventId] = useState(request.eventId ?? "");
  const [channels, setChannels] = useState<MediaChannel[]>(request.channels);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!title.trim()) return setError("Informe o título.");
    if (!dueDate) return setError("Informe a data pedida.");
    if (ministry === "" || (ministry === OTHER && !ministryOther.trim())) return setError("Informe o ministério.");
    setPending(true);
    setError(null);
    try {
      // Só o que mudou: data parada passa pela conferência de prazo da API (400 em pedido atrasado).
      const body: UpdateRequestBody = {};
      if (title.trim() !== request.title) body.title = title.trim();
      if (dueDate !== request.dueDate) body.dueDate = dueDate;
      if (campaignStartDate !== (request.campaignStartDate ?? "")) body.campaignStartDate = campaignStartDate || null;
      if (ministry !== (request.ministryId ?? (request.ministryOther ? OTHER : "")) || (ministry === OTHER && ministryOther.trim() !== (request.ministryOther ?? ""))) {
        // A API confere os dois campos juntos: manda os dois, um deles vazio.
        body.ministryId = ministry === OTHER ? null : ministry;
        body.ministryOther = ministry === OTHER ? ministryOther.trim() : null;
      }
      if (eventId !== (request.eventId ?? "")) body.eventId = eventId || null;
      const same = channels.length === request.channels.length && channels.every((c) => request.channels.includes(c));
      if (!same) body.channels = [...channels];
      if (Object.keys(body).length === 0) return onCancel();
      onSaved(await mediaRequestsApi.update(request.id, body));
    } catch (err) {
      setError(getApiErrorMessage(err));
      setPending(false);
    }
  }

  const toggle = (channel: MediaChannel, on: boolean) =>
    setChannels((list) => (on ? [...list.filter((c) => c !== channel), channel] : list.filter((c) => c !== channel)));

  return (
    <section aria-label="Corrigir pedido" className="space-y-3 rounded-lg border bg-muted/30 p-4">
      <div className="space-y-1.5">
        <Label htmlFor="edit-title">Título</Label>
        <Input id="edit-title" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="edit-due">Data pedida</Label>
          <DateField id="edit-due" className="sm:w-full" value={dueDate} onChange={setDueDate} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="edit-start">Início da campanha</Label>
          <DateField id="edit-start" className="sm:w-full" value={campaignStartDate} onChange={setCampaignStartDate} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="edit-ministry">Ministério</Label>
          <select id="edit-ministry" className={SELECT_CLASS} value={ministry} onChange={(e) => setMinistry(e.target.value)}>
            <option value="">Escolha…</option>
            {(config?.ministries ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
            <option value={OTHER}>Outro</option>
          </select>
          {ministry === OTHER && (
            <Input
              aria-label="Nome do ministério"
              maxLength={120}
              value={ministryOther}
              onChange={(e) => setMinistryOther(e.target.value)}
            />
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="edit-event">Evento</Label>
          <select id="edit-event" className={SELECT_CLASS} value={eventId} onChange={(e) => setEventId(e.target.value)}>
            <option value="">Nenhum</option>
            {(config?.events ?? []).map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
        </div>
      </div>
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">Canais</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {(config?.channels ?? []).map((channel) => (
            <label key={channel} className="flex items-center gap-2 text-sm">
              <Checkbox checked={channels.includes(channel)} onCheckedChange={(on) => toggle(channel, on === true)} />
              {MEDIA_CHANNEL_LABELS[channel]}
            </label>
          ))}
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="button" disabled={pending} onClick={() => void save()}>
          {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          Salvar correção
        </Button>
      </div>
    </section>
  );
}
