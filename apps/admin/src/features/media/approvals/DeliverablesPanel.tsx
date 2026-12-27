import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, FileText, Plus, Send, Trash2, Undo2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ConfirmDialog, IconButton, StatusBadge } from "@/components/kit";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { getApiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { KIND_ICONS } from "../library/kind-icons";
import { TASKS_PATH } from "../tasks/paths";
import { TaskSection } from "../tasks/TaskSection";
import type { TaskDetail } from "../tasks/types";
import { approvalsApi } from "./api";
import { STATE_LABEL, STATE_TONE } from "./approval-helpers";
import { ApprovalStepsRow } from "./ApprovalStepsRow";
import { NewVersionDialog } from "./NewVersionDialog";
import { SendForApprovalDialog } from "./SendForApprovalDialog";
import type { Deliverable, SendPreview } from "./types";
import { useApprovalChanges } from "./use-approval-changes";
import { useDeliverables } from "./use-deliverables";

/** Demanda encerrada não recebe mais versão. */
const CLOSED: TaskDetail["status"][] = ["PUBLISHED", "CANCELED"];

/** Área "Entregas" do cartão: as versões, da mais nova para a mais antiga, e o caminho da aprovação. */
export function DeliverablesPanel({ task }: { task: TaskDetail }) {
  const [creating, setCreating] = useState(false);
  const query = useDeliverables(task.id);
  const versions = query.data ?? [];
  const canTouch = task.permissions.canAct && !CLOSED.includes(task.status);
  const hasDraft = versions.some((v) => v.state === "DRAFT");

  return (
    <TaskSection
      title="Entregas"
      action={canTouch && query.data && !hasDraft && <IconButton icon={Plus} label="Nova versão" onClick={() => setCreating(true)} />}
    >
      {query.isPending && <p className="text-sm text-muted-foreground">Carregando…</p>}
      {query.isError && !query.data && (
        <p role="alert" className="text-sm text-destructive">
          {getApiErrorMessage(query.error)}
        </p>
      )}
      {query.data && versions.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma versão ainda.</p>}
      {versions.map((version, i) => (
        <VersionItem key={version.id} task={task} version={version} newest={i === 0} canTouch={canTouch} />
      ))}
      <NewVersionDialog taskId={task.id} number={(versions[0]?.version ?? 0) + 1} open={creating} onOpenChange={setCreating} />
    </TaskSection>
  );
}

interface VersionItemProps {
  task: TaskDetail;
  version: Deliverable;
  newest: boolean;
  canTouch: boolean;
}

function VersionItem({ task, version, newest, canTouch }: VersionItemProps) {
  const [open, setOpen] = useState(newest);
  const { state } = version;

  // Uma versão nova recolhe a anterior.
  const [wasNewest, setWasNewest] = useState(newest);
  if (wasNewest !== newest) {
    setWasNewest(newest);
    setOpen(newest);
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-lg border">
      <div className="flex min-h-11 items-center gap-1 pr-1">
        <CollapsibleTrigger className="flex min-w-0 flex-1 flex-wrap items-center gap-2 px-3 py-2 text-left text-sm">
          <ChevronDown className={cn("h-4 w-4 flex-none transition-transform", !open && "-rotate-90")} aria-hidden="true" />
          <span className="font-medium">Versão {version.version}</span>
          <StatusBadge label={STATE_LABEL[state]} tone={STATE_TONE[state]} />
        </CollapsibleTrigger>
        {canTouch && state === "DRAFT" && <DraftActions task={task} version={version} />}
        {canTouch && state === "IN_APPROVAL" && <WithdrawAction task={task} version={version} />}
      </div>
      <CollapsibleContent className="space-y-3 px-3 pb-3">
        <p className="text-xs text-muted-foreground">
          {version.createdBy?.name && `${version.createdBy.name} · `}
          {formatDate(version.sentForApprovalAt ?? version.createdAt, "datetime")}
        </p>
        {version.notes && <p className="whitespace-pre-wrap break-words text-sm">{version.notes}</p>}
        <VersionThumbs taskId={task.id} version={version} />
        <ApprovalStepsRow taskId={task.id} version={version} />
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Miniaturas que abrem o visualizador no arquivo. */
function VersionThumbs({ taskId, version }: { taskId: string; version: Deliverable }) {
  return (
    <ul className="flex flex-wrap gap-3">
      {version.files.map((file) => {
        const Icon = KIND_ICONS[file.asset.kind] ?? FileText;
        const name = file.label ?? file.asset.originalName;
        const count = file.annotations.length;
        return (
          <li key={file.id} className="w-28">
            <Link to={`${TASKS_PATH}/${taskId}/versao/${version.id}?arquivo=${file.id}`} title={name} className="block space-y-1 text-xs">
              {file.asset.urls.thumb ? (
                <img src={file.asset.urls.thumb} alt="" loading="lazy" className="h-24 w-28 rounded-md border object-cover" />
              ) : (
                <span className="flex h-24 w-28 items-center justify-center rounded-md border bg-muted text-muted-foreground">
                  <Icon className="h-8 w-8" aria-hidden="true" />
                </span>
              )}
              <span className="block truncate">{name}</span>
              {count > 0 && <span className="block text-muted-foreground">{count === 1 ? "1 comentário" : `${count} comentários`}</span>}
              {file.asset.status === "PROCESSING" && <span className="block text-muted-foreground">Processando…</span>}
              {file.asset.status === "FAILED" && <span className="block text-destructive">Falhou ao processar</span>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function DraftActions({ task, version }: { task: TaskDetail; version: Deliverable }) {
  const qc = useQueryClient();
  const change = useApprovalChanges(task.id);
  const [preview, setPreview] = useState<SendPreview | null>(null);
  const [asking, setAsking] = useState<"send" | "remove" | null>(null);
  const [loading, setLoading] = useState(false);

  /** Os aprovadores vêm antes de abrir: o formulário nasce com o contato preenchido. */
  async function askToSend() {
    setLoading(true);
    try {
      setPreview(
        await qc.fetchQuery({
          queryKey: ["media", "send-preview", version.id],
          queryFn: () => approvalsApi.sendPreview(task.id, version.id),
          staleTime: 0,
        }),
      );
      setAsking("send");
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <IconButton icon={Trash2} label="Apagar rascunho" onClick={() => setAsking("remove")} />
      <IconButton icon={Send} label="Enviar para aprovação" disabled={loading} onClick={() => void askToSend()} />
      {preview && (
        <SendForApprovalDialog
          taskId={task.id}
          version={version}
          preview={preview}
          open={asking === "send"}
          onOpenChange={(open) => !open && setAsking(null)}
        />
      )}
      <ConfirmDialog
        open={asking === "remove"}
        onOpenChange={(open) => !open && setAsking(null)}
        title={`Apagar o rascunho da versão ${version.version}?`}
        description="Os arquivos dele são apagados junto."
        confirmLabel="Apagar"
        destructive
        onConfirm={() => change(() => approvalsApi.removeDraft(task.id, version.id))}
      />
    </>
  );
}

function WithdrawAction({ task, version }: { task: TaskDetail; version: Deliverable }) {
  const change = useApprovalChanges(task.id);
  const [asking, setAsking] = useState(false);
  return (
    <>
      <IconButton icon={Undo2} label="Retirar" onClick={() => setAsking(true)} />
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={`Retirar a versão ${version.version} da aprovação?`}
        description="Quem está aprovando deixa de poder responder. Para voltar, envie uma nova versão."
        confirmLabel="Retirar"
        onConfirm={() => change(() => approvalsApi.withdraw(task.id, version.id))}
      />
    </>
  );
}
