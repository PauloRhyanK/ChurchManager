import { useQuery } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { IconButton } from "@/components/kit";
import { Input } from "@/components/ui/input";
import { BriefingForm } from "../../requests/form/BriefingForm";
import { loadDraft, tokenStillValid, type BriefingDraft } from "../../requests/form/briefing-draft";
import type { BriefingConfig, BriefingResult } from "../../requests/types";
import { apiStatus, publicErrorMessage, publicMediaApi } from "../api";
import { PublicShell } from "../PublicShell";

/** Rascunho com token ainda válido segue com ele e com os anexos; vencido, fica o texto com o token novo e sem anexos. */
function startingDraft(key: string, config: BriefingConfig): BriefingDraft | null {
  const loaded = loadDraft(key);
  if (!loaded) return loaded;
  // Peça que a igreja escondeu ou desativou desde o rascunho não tem mais caixa para marcar: sai do pedido.
  const offered = new Set(config.pieceTypes.map((t) => t.id));
  const draft = { ...loaded, values: { ...loaded.values, items: loaded.values.items.filter((i) => offered.has(i.pieceTypeId)) } };
  if (tokenStillValid(draft)) return draft;
  return { ...draft, formToken: config.formToken ?? "", formTokenAt: Date.now(), attachments: [] };
}

function Done({ result }: { result: BriefingResult }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(result.trackingUrl);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }
  return (
    <section className="space-y-4 rounded-xl border bg-card p-5">
      <h1 className="flex items-center gap-2 text-xl font-semibold">
        <Check className="h-5 w-5 text-emerald-600" aria-hidden="true" />
        Pedido nº {result.number} enviado
      </h1>
      {result.urgent && (
        <p className="text-sm text-amber-800 dark:text-amber-300">
          Este pedido entrou como urgente e depende de aceite da coordenação.
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        Guarde este link: é por ele que você acompanha o pedido e conversa com a equipe.
      </p>
      <div className="flex items-center gap-2">
        <Input readOnly aria-label="Link de acompanhamento" value={result.trackingUrl} onFocus={(e) => e.currentTarget.select()} />
        <IconButton icon={Copy} label="Copiar link" onClick={() => void copy()} />
      </div>
      <p className="break-all text-xs text-muted-foreground">{result.trackingUrl}</p>
      {copied === "yes" && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">Link copiado.</p>}
      {copied === "no" && (
        <p role="status" className="text-sm text-destructive">Não foi possível copiar. Selecione o link e copie à mão.</p>
      )}
    </section>
  );
}

export default function BriefingPage() {
  const { slug = "" } = useParams();
  const api = useMemo(() => publicMediaApi(slug), [slug]);
  const draftKey = `media-briefing:${slug}`;
  const [result, setResult] = useState<BriefingResult | null>(null);

  // O `formToken` vem junto: nunca recarrega sozinho nem entra em cache.
  const q = useQuery({
    queryKey: ["media-public-briefing", slug],
    queryFn: () => api.briefing(),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const draft = useMemo(() => (q.data ? startingDraft(draftKey, q.data) : null), [q.data, draftKey]);

  if (q.isError) {
    return (
      <PublicShell>
        <p role="alert" className="rounded-xl border bg-card p-5 text-sm">
          {apiStatus(q.error) === 404 ? "Esta igreja não está recebendo pedidos por aqui." : publicErrorMessage(q.error)}
        </p>
      </PublicShell>
    );
  }
  if (!q.data) {
    return (
      <PublicShell>
        <p className="text-sm text-muted-foreground">Carregando…</p>
      </PublicShell>
    );
  }
  const config = q.data;

  return (
    <PublicShell church={config.church}>
      {result ? (
        <Done result={result} />
      ) : (
        <>
          <h1 className="text-xl font-semibold">Pedido para a equipe de mídia</h1>
          {config.intro && <p className="whitespace-pre-line text-sm text-muted-foreground">{config.intro}</p>}
          <BriefingForm
            config={config}
            mode="public"
            draftKey={draftKey}
            uploadBase={api.uploadBase}
            initialDraft={draft}
            onTokenExpired={async () => {
              const fresh = await api.briefing();
              if (!fresh.formToken) throw new Error("O servidor não devolveu um formulário novo. Recarregue a página.");
              return fresh.formToken;
            }}
            onSubmit={(body) => api.submitBriefing(body)}
            onDone={setResult}
          />
        </>
      )}
    </PublicShell>
  );
}
