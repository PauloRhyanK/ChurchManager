import { useQuery } from "@tanstack/react-query";
import { Columns2 } from "lucide-react";
import { useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { EmptyState, PageShell, StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { getApiErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { retryUnlessClientError } from "../library/api";
import { taskKeys, tasksApi } from "../tasks/api";
import { TASKS_PATH } from "../tasks/paths";
import { AnnotatedFile, type AnnotationFocus } from "./AnnotatedFile";
import { AnnotationList } from "./AnnotationList";
import { approvalsApi } from "./api";
import { STATE_LABEL, STATE_TONE } from "./approval-helpers";
import { ApprovalStepsRow } from "./ApprovalStepsRow";
import { CompareView } from "./CompareView";
import type { Deliverable, DeliverableFile } from "./types";
import { useApprovalChanges } from "./use-approval-changes";
import { useDeliverables } from "./use-deliverables";

const viewable = (f: DeliverableFile) => ({
  id: f.id,
  label: f.label ?? f.asset.originalName,
  media: f.media,
  url: f.url,
  width: f.asset.width,
  height: f.asset.height,
  annotations: f.annotations,
});
/** O par é pelo rótulo dado à versão, não pelo nome do arquivo. */
const comparable = (v: Deliverable) => ({ number: v.version, files: v.files.map((f) => ({ ...viewable(f), label: f.label })) });

/** `/midia/demandas/:id/versao/:did`: os arquivos grandes, os comentários e as respostas da versão. */
export default function DeliverableViewerPage() {
  const { id = "", did = "" } = useParams();
  const query = useDeliverables(id);
  // Quem só aprova não vê o cartão (404): a página segue com o número da versão.
  const task = useQuery({ queryKey: taskKeys.detail(id), queryFn: () => tasksApi.get(id), retry: retryUnlessClientError });
  const version = query.data?.find((v) => v.id === did);
  const title = task.data ? `#${task.data.number} · ${task.data.title}` : version ? `Versão ${version.version}` : "Versão";
  const back = task.data ? { to: `${TASKS_PATH}/${id}`, label: "Demanda" } : undefined;

  return (
    <PageShell title={title} description={task.data && version ? `Versão ${version.version}` : undefined} back={back}>
      {query.isPending && <p className="text-sm text-muted-foreground">Carregando…</p>}
      {!version && !query.isPending && (
        <EmptyState
          title="Versão não encontrada"
          description={query.isError ? getApiErrorMessage(query.error) : "Ela pode ter sido apagada, ou não está disponível para você."}
        />
      )}
      {version && (
        <Viewer
          key={did}
          taskId={id}
          version={version}
          previous={query.data!.find((v) => v.version < version.version)}
          canTouch={task.data?.permissions.canAct ?? false}
          reload={() => void query.refetch()}
        />
      )}
    </PageShell>
  );
}

interface ViewerProps {
  taskId: string;
  version: Deliverable;
  previous: Deliverable | undefined;
  canTouch: boolean;
  reload: () => void;
}

function Viewer({ taskId, version, previous, canTouch, reload }: ViewerProps) {
  const change = useApprovalChanges(taskId);
  const [params, setParams] = useSearchParams();
  const [comparing, setComparing] = useState(false);
  const [focus, setFocus] = useState<AnnotationFocus>(null);
  const file = version.files.find((f) => f.id === params.get("arquivo")) ?? version.files[0];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge label={STATE_LABEL[version.state]} tone={STATE_TONE[version.state]} />
        {previous && (
          <Button type="button" size="sm" variant={comparing ? "default" : "outline"} aria-pressed={comparing} onClick={() => setComparing(!comparing)}>
            <Columns2 className="mr-2 h-4 w-4" aria-hidden="true" />
            Comparar
          </Button>
        )}
      </div>
      {version.notes && <p className="max-w-3xl whitespace-pre-wrap break-words text-sm">{version.notes}</p>}
      <ApprovalStepsRow taskId={taskId} version={version} />

      {comparing && previous && <CompareView current={comparable(version)} previous={comparable(previous)} />}
      {!comparing && file && (
        <>
          {version.files.length > 1 && (
            <nav aria-label="Arquivos da versão" className="flex flex-wrap gap-2">
              {version.files.map((f) => (
                <Button
                  key={f.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-current={f.id === file.id ? "true" : undefined}
                  className={cn("max-w-full", f.id === file.id && "border-primary text-primary")}
                  onClick={() => setParams({ arquivo: f.id }, { replace: true })}
                >
                  <span className="truncate">{f.label ?? f.asset.originalName}</span>
                </Button>
              ))}
            </nav>
          )}
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <AnnotatedFile
              key={file.id}
              file={viewable(file)}
              annotations={file.annotations}
              canAnnotate={version.state !== "DRAFT"}
              onAdd={async (a) => void (await change(() => approvalsApi.annotate(taskId, version.id, file.id, a)))}
              focus={focus}
              onFocus={(id) => setFocus({ id })}
              onExpired={reload}
            />
            <section aria-label="Comentários do arquivo" className="space-y-2">
              <h2 className="text-sm font-semibold">Comentários</h2>
              <AnnotationList
                annotations={file.annotations}
                focus={focus}
                onFocus={(id) => setFocus({ id })}
                canDelete={(a) => a.canDelete}
                onDelete={(a) => change(() => approvalsApi.removeAnnotation(a.id))}
                onResolve={
                  canTouch
                    ? (a, resolved) =>
                        void change(() => approvalsApi.setResolved(a.id, resolved)).catch((err: unknown) => toast.error(getApiErrorMessage(err)))
                    : undefined
                }
              />
            </section>
          </div>
        </>
      )}
    </div>
  );
}
