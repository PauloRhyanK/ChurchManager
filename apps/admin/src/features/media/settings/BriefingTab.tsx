import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { errorText } from "@/features/members/shared/helpers";
import { mediaSettingsApi, mediaSettingsKeys } from "./api";

export function BriefingTab({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: mediaSettingsKeys.workflow, queryFn: mediaSettingsApi.workflow });
  const [enabled, setEnabled] = useState(false);
  const [intro, setIntro] = useState("");
  const [emails, setEmails] = useState("");

  useEffect(() => {
    if (!q.data) return;
    setEnabled(q.data.briefingEnabled);
    setIntro(q.data.briefingIntro ?? "");
    setEmails(q.data.notifyEmails.join("\n"));
  }, [q.data]);

  const save = useMutation({
    // Só estes três campos: o servidor recusa qualquer outro.
    mutationFn: () =>
      mediaSettingsApi.saveWorkflow({
        briefingEnabled: enabled,
        briefingIntro: intro.trim(),
        notifyEmails: emails
          .split("\n")
          .map((e) => e.trim())
          .filter(Boolean),
      }),
    onSuccess: (data) => {
      qc.setQueryData(mediaSettingsKeys.workflow, data);
      toast.success("Configuração salva.");
    },
    onError: (e) => toast.error(errorText(e)),
  });

  async function copy() {
    if (!q.data) return;
    try {
      await navigator.clipboard.writeText(q.data.briefingUrl);
      toast.success("Link copiado.");
    } catch {
      toast.error("Não foi possível copiar. Selecione o link e copie à mão.");
    }
  }

  if (q.isError) return <p role="alert" className="text-sm text-destructive">{errorText(q.error)}</p>;
  if (!q.data) return <p className="text-sm text-muted-foreground">Carregando…</p>;

  return (
    <div className="max-w-2xl space-y-5">
      <div className="flex items-center justify-between gap-3 rounded-xl border bg-card p-4">
        <div>
          <Label htmlFor="briefing-enabled" className="font-medium">Formulário público de briefing</Label>
          <p className="text-xs text-muted-foreground">Quando desligado, o link não recebe pedidos.</p>
        </div>
        <Switch id="briefing-enabled" checked={enabled} disabled={!canEdit} onCheckedChange={setEnabled} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="briefing-url">Link do formulário</Label>
        <div className="flex items-center gap-2">
          <Input id="briefing-url" readOnly value={q.data.briefingUrl} />
          <IconButton icon={Copy} label="Copiar link" onClick={() => void copy()} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="briefing-intro">Texto de abertura</Label>
        <Textarea id="briefing-intro" rows={4} maxLength={2000} value={intro} disabled={!canEdit} onChange={(e) => setIntro(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="briefing-emails">E-mails avisados</Label>
        <Textarea id="briefing-emails" rows={4} value={emails} disabled={!canEdit} onChange={(e) => setEmails(e.target.value)} />
        <p className="text-xs text-muted-foreground">Um por linha, até 10. Recebem aviso a cada pedido novo.</p>
      </div>
      {canEdit && (
        <div className="flex justify-end">
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Salvando…" : "Salvar"}
          </Button>
        </div>
      )}
    </div>
  );
}
