import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck } from "lucide-react";
import { useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { apiStatus, publicErrorMessage } from "../api";
import { PublicShell } from "../PublicShell";
import { fetchUploadPage } from "./api";
import { clearBatchSession, loadBatchSession, saveBatchSession, type BatchSession } from "./batch-session";
import { FilesStep } from "./FilesStep";
import { IdentityStep } from "./IdentityStep";

const CLOSED = "Este link de envio foi encerrado.";
const ENDED = "Sua sessão de envio terminou. Comece de novo.";

type Step = { name: "identity"; notice?: string } | { name: "files"; session: BatchSession } | { name: "thanks"; received: number };

/** `/p/:slug/enviar/:token`: quem não tem conta manda fotos e vídeos em três passos. */
export default function UploadPage() {
  const { slug = "", token = "" } = useParams();
  const page = useQuery({
    queryKey: ["media-public-upload", slug, token],
    queryFn: () => fetchUploadPage(slug, token),
    retry: false,
    // A volta para a aba (a galeria do celular abre por cima) ou da rede não relê a página.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [saved] = useState(() => loadBatchSession(token));
  const [person, setPerson] = useState({ name: saved?.name ?? "", contact: saved?.contact ?? "" });
  const [step, setStep] = useState<Step>(saved ? { name: "files", session: saved } : { name: "identity" });
  const [closed, setClosed] = useState(false);

  const onClosed = useCallback(() => {
    clearBatchSession(token);
    setClosed(true);
  }, [token]);
  const onEnded = useCallback(() => {
    clearBatchSession(token);
    setStep({ name: "identity", notice: ENDED });
  }, [token]);

  const status = apiStatus(page.error);
  // Releitura que falha com a página já aberta não derruba o envio; só o fim do link derruba.
  if (closed || (page.isError && (!page.data || status === 410 || status === 404))) {
    return (
      <PublicShell church={page.data?.church}>
        <p role="alert" className="rounded-xl border bg-card p-5 text-sm">
          {closed || status === 410 ? CLOSED : status === 404 ? "Link não encontrado." : publicErrorMessage(page.error)}
        </p>
      </PublicShell>
    );
  }
  if (!page.data) {
    return (
      <PublicShell>
        <p className="text-sm text-muted-foreground">Carregando…</p>
      </PublicShell>
    );
  }

  return (
    <PublicShell church={page.data.church}>
      <div className="space-y-1">
        <h1 className="break-words text-2xl font-bold tracking-tight">{page.data.title}</h1>
        {step.name === "identity" && page.data.message && (
          <p className="whitespace-pre-line text-sm text-muted-foreground">{page.data.message}</p>
        )}
      </div>

      {step.name === "identity" && (
        <IdentityStep
          slug={slug}
          token={token}
          consentText={page.data.consentText}
          initial={person}
          notice={step.notice}
          onClosed={onClosed}
          onStart={(session) => {
            saveBatchSession(token, session);
            setPerson({ name: session.name, contact: session.contact });
            setStep({ name: "files", session });
          }}
        />
      )}
      {step.name === "files" && (
        <FilesStep
          slug={slug}
          token={token}
          page={page.data}
          session={step.session}
          onClosed={onClosed}
          onEnded={onEnded}
          onDone={(received) => {
            clearBatchSession(token);
            setStep(received > 0 ? { name: "thanks", received } : { name: "identity", notice: "Nenhum arquivo chegou. Tente de novo." });
          }}
        />
      )}
      {step.name === "thanks" && (
        <section className="flex flex-col items-center gap-3 rounded-xl border bg-card px-5 py-10 text-center">
          <CircleCheck className="h-12 w-12 text-emerald-600" aria-hidden="true" />
          <h2 className="text-xl font-semibold">Obrigado!</h2>
          <p>
            Recebemos {step.received.toLocaleString("pt-BR")} {step.received === 1 ? "arquivo" : "arquivos"}.
          </p>
          <Button variant="outline" className="mt-3" onClick={() => setStep({ name: "identity" })}>
            Enviar mais
          </Button>
        </section>
      )}
    </PublicShell>
  );
}
