import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Clock, Landmark, RefreshCw, Save } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { IconButton, StatGrid } from "@/components/kit";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents, toDateInputValue } from "@/lib/format";
import { AccountSelect, CategorySelect, LEDGER_KEY, ledgerApi, useInvalidateLedger, type LedgerSettings } from "../shared";
import { asaasBridgeApi } from "./asaas-bridge-api";

const STATUS_KEY = [...LEDGER_KEY, "bridge", "status"] as const;

function firstOfMonth(monthsBack: number) {
  const d = new Date();
  return toDateInputValue(new Date(d.getFullYear(), d.getMonth() - monthsBack, 1));
}

/** Mapeamento de contas e categorias. Reenvia as configurações inteiras: a rota substitui todos os campos. */
function MappingForm({ settings }: { settings: LedgerSettings }) {
  const invalidate = useInvalidateLedger();
  const [gateway, setGateway] = useState(settings.gatewayAccountId ?? "");
  const [cotas, setCotas] = useState(settings.cotasCategoryId ?? "");
  const [events, setEvents] = useState(settings.eventsCategoryId ?? "");
  const [photos, setPhotos] = useState(settings.mediaPhotosCategoryId ?? "");
  const save = useMutation({
    mutationFn: () =>
      ledgerApi.putSettings({
        approvalThresholdCents: settings.approvalThresholdCents,
        gatewayAccountId: gateway || null,
        cotasCategoryId: cotas || null,
        eventsCategoryId: events || null,
        titheCategoryId: settings.titheCategoryId,
        offeringCategoryId: settings.offeringCategoryId,
        mediaPhotosCategoryId: photos || null,
        remittancePercentBps: settings.remittancePercentBps,
      }),
    onSuccess: async () => {
      await invalidate();
      toast.success("Mapeamento salvo.");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  return (
    <div className="max-w-2xl space-y-4">
      <div className="space-y-1.5">
        <label className="text-sm font-medium">Conta do saldo no Asaas</label>
        <AccountSelect value={gateway} onChange={setGateway} allLabel="Nenhuma" />
        <p className="text-xs text-muted-foreground">Use uma conta do tipo “Gateway”. Sem ela, nada é lançado.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Categoria das cotas</label>
          <CategorySelect kind="INCOME" value={cotas} onChange={setCotas} allLabel="Padrão (Campanhas)" />
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Categoria dos ingressos</label>
          <CategorySelect kind="INCOME" value={events} onChange={setEvents} allLabel="Padrão (Eventos)" />
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Categoria das fotos do culto</label>
          <CategorySelect kind="INCOME" value={photos} onChange={setPhotos} allLabel="Padrão (Doações)" />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">As taxas do Asaas entram como despesa em “Tarifas bancárias e taxas de pagamento”.</p>
      <Button onClick={() => save.mutate()} disabled={save.isPending}>
        <Save className="mr-2 h-4 w-4" aria-hidden="true" />
        {save.isPending ? "Salvando…" : "Salvar mapeamento"}
      </Button>
    </div>
  );
}

/** Integração Asaas → livro-caixa: mapeamento, situação e reprocessamento do histórico. */
export function AsaasIntegrationTab() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: STATUS_KEY, queryFn: asaasBridgeApi.status });
  const settings = useQuery({ queryKey: [...LEDGER_KEY, "settings"], queryFn: ledgerApi.settings });
  const [from, setFrom] = useState(firstOfMonth(2));
  const [to, setTo] = useState(toDateInputValue(new Date()));

  const backfill = useMutation({
    mutationFn: () => asaasBridgeApi.backfill(from, to),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: LEDGER_KEY });
      if (r.warning) toast.warning(`Nada foi lançado: ${r.warning}.`);
      else
        toast.success(
          `${r.payments} pagamentos conferidos: ${r.created} lançados, ${r.canceled + r.reversed} estornos, ${r.error} com erro.`,
        );
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  const s = status.data;
  return (
    <div className="space-y-6">
      {s && !s.configured && (
        <Alert>
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            Escolha abaixo a conta do tipo “Gateway” que representa o saldo no Asaas. Enquanto não houver, os pagamentos não vão para o livro-caixa.
          </AlertDescription>
        </Alert>
      )}
      <StatGrid
        loading={status.isLoading}
        columns={3}
        items={[
          {
            title: "Última sincronização",
            value: s?.lastSyncAt ? new Date(s.lastSyncAt).toLocaleString("pt-BR") : "—",
            icon: Clock,
            hint: "Último pagamento lançado ou reprocessamento concluído.",
          },
          {
            title: "Pendentes",
            value: s ? `${s.pendingCount} (${formatCents(s.pendingCents)})` : "—",
            icon: s && s.pendingCount > 0 ? AlertTriangle : CheckCircle2,
            hint: "Pagamentos confirmados no Asaas que ainda não viraram lançamento.",
            iconColor: s && s.pendingCount > 0 ? "bg-amber-100 text-amber-700" : undefined,
          },
          { title: "Lançamentos do Asaas", value: String(s?.entriesCount ?? 0), icon: Landmark },
        ]}
      />

      {settings.data && <MappingForm key={JSON.stringify(settings.data)} settings={settings.data} />}

      <section className="max-w-2xl space-y-3 rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Reprocessar histórico</h3>
        <p className="text-xs text-muted-foreground">
          Cria os lançamentos que faltam para os pagamentos do período. Não duplica o que já foi lançado.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">De</label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Até</label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
          </div>
          <IconButton
            icon={RefreshCw}
            label="Reprocessar o período"
            variant="outline"
            disabled={backfill.isPending || !from || !to || from > to || !s?.configured}
            onClick={() => backfill.mutate()}
            className={backfill.isPending ? "[&_svg]:animate-spin" : undefined}
          />
          <IconButton icon={RefreshCw} label="Atualizar situação" variant="ghost" onClick={() => void status.refetch()} />
        </div>
      </section>

      {s && s.errors.length > 0 && (
        <section className="max-w-2xl space-y-2">
          <h3 className="text-sm font-semibold">Erros recentes</h3>
          <ul className="space-y-1 text-sm">
            {s.errors.map((e) => (
              <li key={e.paymentId} className="rounded border border-destructive/30 bg-destructive/5 px-3 py-2">
                <span className="font-mono text-xs">{e.paymentId}</span> — {e.message}
                <span className="ml-2 text-xs text-muted-foreground">{new Date(e.at).toLocaleString("pt-BR")}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Corrija a causa (conta, categoria, período) e reprocesse o período.</p>
        </section>
      )}
    </div>
  );
}
