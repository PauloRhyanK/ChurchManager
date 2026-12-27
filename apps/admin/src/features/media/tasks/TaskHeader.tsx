import { Ban, RotateCcw, Send } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog, IconButton, StatusBadge, statusProps } from "@/components/kit";
import { SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatDate } from "@/lib/format";
import { tasksApi } from "./api";
import { DayInput, EditableText, OptionSelect } from "./fields";
import { MEDIA_TASK_STATUS } from "./labels";
import { PublishDialog } from "./PublishDialog";
import { ReasonDialog } from "./ReasonDialog";
import { DueBadge, UrgentBadge } from "./TaskCard";
import type { TaskDetail } from "./types";
import type { TaskChanges } from "./use-task-changes";
import type { TaskOptions } from "./use-task-options";

interface TaskHeaderProps {
  task: TaskDetail;
  changes: TaskChanges;
  options: TaskOptions;
}

/** Topo do cartão: número, título, situação, responsável, prazo e as ações da permissão. */
export function TaskHeader({ task, changes, options }: TaskHeaderProps) {
  const { permissions, assignee } = task;
  const [asking, setAsking] = useState<"publish" | "cancel" | "reopen" | null>(null);
  const close = (open: boolean) => !open && setAsking(null);
  /** Os diálogos mostram o próprio erro: a releitura vem só depois de gravar. */
  const act = (work: () => Promise<unknown>) => work().then(changes.reload);

  return (
    <SheetHeader className="space-y-3 border-b px-4 py-4 pr-12 text-left sm:px-6 sm:pr-14">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm tabular-nums text-muted-foreground">#{task.number}</span>
        <StatusBadge {...statusProps(MEDIA_TASK_STATUS, task.status)} />
        {task.urgent && <UrgentBadge />}
        <DueBadge dueDate={task.dueDate} dueState={task.dueState} />
        <div className="ml-auto flex items-center">
          {permissions.canEdit && task.status === "APPROVED" && (
            <IconButton icon={Send} label="Publicar" onClick={() => setAsking("publish")} />
          )}
          {permissions.canAdmin && task.status !== "CANCELED" && (
            <IconButton icon={Ban} label="Cancelar demanda" onClick={() => setAsking("cancel")} />
          )}
          {permissions.canAdmin && task.status === "CANCELED" && (
            <IconButton icon={RotateCcw} label="Reabrir demanda" onClick={() => setAsking("reopen")} />
          )}
        </div>
      </div>

      <EditableText
        value={task.title}
        label="Título"
        maxLength={160}
        required
        canEdit={permissions.canEdit}
        onSave={(title) => changes.update({ title })}
      >
        <SheetTitle className="break-words">{task.title}</SheetTitle>
      </EditableText>
      <SheetDescription className="sr-only">Demanda {task.number}</SheetDescription>

      {task.status === "CANCELED" && (
        <p className="text-sm text-muted-foreground">
          Cancelada em {formatDate(task.canceledAt)}
          {task.cancelReason && `: ${task.cancelReason}`}
        </p>
      )}
      {task.status === "PUBLISHED" && (
        <p className="text-sm text-muted-foreground">
          Publicada em {formatDate(task.publishedAt)}
          {task.publishedUrl && (
            <>
              {" · "}
              <a href={task.publishedUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                ver a publicação
              </a>
            </>
          )}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="task-assignee" className="text-xs text-muted-foreground">
            Responsável
          </label>
          {permissions.canEdit && options.team ? (
            <OptionSelect
              id="task-assignee"
              value={assignee?.id ?? ""}
              options={options.team}
              emptyLabel="Ninguém ainda"
              currentLabel={assignee?.name}
              disabled={changes.saving}
              onChange={(id) => void changes.update({ assigneeId: id || null })}
            />
          ) : (
            <p id="task-assignee" className="text-sm">
              {assignee?.name ?? "Ninguém ainda"}
            </p>
          )}
        </div>
        <div className="space-y-1">
          <label htmlFor="task-due" className="text-xs text-muted-foreground">
            Prazo
          </label>
          {permissions.canEdit ? (
            <DayInput id="task-due" value={task.dueDate} disabled={changes.saving} onSave={(dueDate) => void changes.update({ dueDate })} />
          ) : (
            <p id="task-due" className="text-sm">
              {formatDate(task.dueDate)}
            </p>
          )}
        </div>
      </div>

      <PublishDialog open={asking === "publish"} onOpenChange={close} onConfirm={(body) => act(() => tasksApi.publish(task.id, body))} />
      <ReasonDialog
        open={asking === "cancel"}
        onOpenChange={close}
        title="Cancelar demanda"
        description="A demanda sai do quadro. Dá para reabrir depois."
        confirmLabel="Cancelar demanda"
        destructive
        onConfirm={(reason) => act(() => tasksApi.cancel(task.id, reason))}
      />
      <ConfirmDialog
        open={asking === "reopen"}
        onOpenChange={close}
        title="Reabrir demanda?"
        description="Ela volta para o fim de “A fazer”."
        confirmLabel="Reabrir"
        onConfirm={() => act(() => tasksApi.reopen(task.id))}
      />
    </SheetHeader>
  );
}
