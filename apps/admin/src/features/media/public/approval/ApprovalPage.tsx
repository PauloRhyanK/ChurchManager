import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Columns2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { formatDate } from "@/lib/format";
import { AnnotatedFile, type AnnotationFocus } from "../../approvals/AnnotatedFile";
import { AnnotationList } from "../../approvals/AnnotationList";
import { DECISION } from "../../approvals/approval-helpers";
import { CompareView } from "../../approvals/CompareView";
import { DecisionDialog } from "../../approvals/DecisionDialog";
import type { ApprovalDecision, NewAnnotation } from "../../approvals/types";
import { apiStatus, publicErrorMessage } from "../api";
import { PublicShell } from "../PublicShell";
import { publicApprovalApi, type PublicApprovalView, type PublicFile } from "./api";

const DECISIONS: ApprovalDecision[] = ["CHANGES_REQUESTED", "APPROVED_WITH_NOTES", "APPROVED"];

/** Por que a página está só para leitura; `null` enquanto a pessoa pode responder. */
function closedNotice({ step, version }: PublicApprovalView): string | null {
  if (step.canDecide) return null;
  if (step.status === "DECIDED" && step.decision) return `Você já respondeu: ${DECISION[step.decision].verb}.`;
  if (version.state === "SUPERSEDED" || version.state === "WITHDRAWN") return "Esta versão foi substituída. Você vai receber um novo link.";
  return "A equipe encerrou esta aprovação.";
}

function loadError(err: unknown): string {
  const status = apiStatus(err);
  if (status === 404) return "Link inválido.";
  if (status === 410) return "Este link expirou.";
  return publicErrorMessage(err);
}

/** `/p/:slug/aprovacao/:token`: quem pediu a peça vê, comenta e responde pelo celular, sem login. */
export default function ApprovalPage() {
  const { slug = "", token = "" } = useParams();
  const api = useMemo(() => publicApprovalApi(slug), [slug]);
  const qc = useQueryClient();
  const key = useMemo(() => ["media-public-approval", slug, token], [slug, token]);
  const q = useQuery({ queryKey: key, queryFn: () => api.get(token), retry: false });
  const [deciding, setDeciding] = useState<ApprovalDecision | null>(null);
  const [justAnswered, setJustAnswered] = useState(false);
  const [comparing, setComparing] = useState(false);
  const view = q.data;

  /** Escrita recusada por conflito: a página mudou por trás, então relê. O motivo segue para a tela. */
  async function write<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (apiStatus(err) === 409) void q.refetch();
      throw new Error(publicErrorMessage(err));
    }
  }
  const patchFile = (fileId: string, change: (f: PublicFile) => PublicFile) =>
    qc.setQueryData<PublicApprovalView>(key, (v) =>
      v && { ...v, version: { ...v.version, files: v.version.files.map((f) => (f.id === fileId ? change(f) : f)) } },
    );

  async function annotate(fileId: string, a: NewAnnotation) {
    const created = await write(() => api.annotate(token, fileId, a));
    patchFile(fileId, (f) => ({ ...f, annotations: [...f.annotations, created] }));
  }
  async function removeAnnotation(fileId: string, id: string) {
    await write(() => api.removeAnnotation(token, id));
    patchFile(fileId, (f) => ({ ...f, annotations: f.annotations.filter((a) => a.id !== id) }));
  }
  async function decide(note: string) {
    try {
      qc.setQueryData(key, await write(() => api.decide(token, { decision: deciding!, ...(note ? { note } : {}) })));
    } catch (err) {
      // Com o aviso solto, ele fica na tela mesmo que a releitura feche a resposta.
      toast.error((err as Error).message);
      throw err;
    }
    setJustAnswered(true);
    window.scrollTo?.({ top: 0 });
  }

  if (!view) {
    return (
      <PublicShell>
        {q.isError ? (
          <p role="alert" className="rounded-xl border bg-card p-5 text-sm">
            {loadError(q.error)}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        )}
      </PublicShell>
    );
  }

  const { step, version, previous, briefing, task } = view;
  const notice = closedNotice(view);
  const mine = version.files.flatMap((f) => f.annotations).filter((a) => a.mine).length;

  return (
    <PublicShell church={view.church}>
      <section className="space-y-1">
        <h1 className="break-words text-xl font-semibold">{task.title}</h1>
        <p className="text-sm text-muted-foreground">
          {task.pieceType && `${task.pieceType} · `}Versão {version.number}
        </p>
        {step.canDecide && step.dueAt && <p className="text-sm text-muted-foreground">Responder até {formatDate(step.dueAt, "datetime")}</p>}
      </section>

      {justAnswered && step.decision ? (
        <div role="status" className="space-y-1 rounded-xl border border-primary/40 bg-primary/5 p-4">
          <p className="font-semibold">Resposta enviada</p>
          <p className="text-sm">
            Você {DECISION[step.decision].verb}. A equipe já recebeu. Este link continua abrindo, só para consulta.
          </p>
        </div>
      ) : (
        notice && (
          <p role="status" className="rounded-xl border bg-card p-4 text-sm font-medium">
            {notice}
          </p>
        )
      )}

      {version.notes && (
        <section className="space-y-1">
          <h2 className="text-sm font-semibold">O que mudou</h2>
          <p className="whitespace-pre-wrap break-words text-sm">{version.notes}</p>
        </section>
      )}
      {briefing && (
        <Collapsible className="rounded-xl border bg-card">
          <CollapsibleTrigger className="group flex min-h-11 w-full items-center justify-between px-4 text-sm font-medium">
            O que o briefing pediu
            <ChevronDown className="h-4 w-4 transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-3 px-4 pb-4 text-sm">
            <p className="whitespace-pre-wrap break-words">{briefing.objective}</p>
            {briefing.mandatoryText && (
              <div>
                <p className="text-xs text-muted-foreground">Texto obrigatório</p>
                <p className="whitespace-pre-wrap break-words">{briefing.mandatoryText}</p>
              </div>
            )}
          </CollapsibleContent>
        </Collapsible>
      )}
      {previous && (
        <Button type="button" variant="outline" className="w-full" aria-pressed={comparing} onClick={() => setComparing(!comparing)}>
          <Columns2 className="mr-2 h-4 w-4" aria-hidden="true" />
          {comparing ? "Voltar aos arquivos" : "Comparar com a versão anterior"}
        </Button>
      )}

      {comparing && previous ? (
        <CompareView current={version} previous={previous} />
      ) : (
        version.files.map((file) => (
          <FileReview
            key={file.id}
            file={file}
            canAnnotate={step.canDecide}
            onAdd={(a) => annotate(file.id, a)}
            onRemove={(id) => removeAnnotation(file.id, id)}
            onExpired={() => void q.refetch()}
          />
        ))
      )}

      {step.canDecide && (
        <>
          {/* Espaço para o rodapé fixo não cobrir o último arquivo. */}
          <div className="h-20" aria-hidden="true" />
          <div className="fixed inset-x-0 bottom-0 z-10 border-t bg-background pb-[env(safe-area-inset-bottom)]">
            <div className="mx-auto grid max-w-xl grid-cols-3 gap-2 px-4 py-3">
              {DECISIONS.map((d) => (
                <Button
                  key={d}
                  type="button"
                  variant={d === "APPROVED" ? "default" : "outline"}
                  className="h-12 whitespace-normal px-2 text-sm leading-tight"
                  onClick={() => setDeciding(d)}
                >
                  {DECISION[d].action}
                </Button>
              ))}
            </div>
          </div>
        </>
      )}
      <DecisionDialog decision={deciding} onClose={() => setDeciding(null)} myComments={mine} onConfirm={decide} />
    </PublicShell>
  );
}

interface FileReviewProps {
  file: PublicFile;
  canAnnotate: boolean;
  onAdd: (a: NewAnnotation) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onExpired: () => void;
}

function FileReview({ file, canAnnotate, onAdd, onRemove, onExpired }: FileReviewProps) {
  const [focus, setFocus] = useState<AnnotationFocus>(null);
  return (
    <section aria-label={file.label ?? "Arquivo"} className="space-y-3">
      {file.label && <h2 className="text-sm font-semibold">{file.label}</h2>}
      <AnnotatedFile
        file={file}
        annotations={file.annotations}
        canAnnotate={canAnnotate}
        onAdd={onAdd}
        focus={focus}
        onFocus={(id) => setFocus({ id })}
        onExpired={onExpired}
      />
      {file.annotations.length > 0 && (
        <AnnotationList
          annotations={file.annotations}
          focus={focus}
          onFocus={(id) => setFocus({ id })}
          canDelete={(a) => canAnnotate && a.mine}
          onDelete={(a) => onRemove(a.id)}
        />
      )}
    </section>
  );
}
