import { useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useEffect } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { getApiErrorMessage } from "@/lib/api";
import { DeliverablesPanel } from "../approvals/DeliverablesPanel";
import { retryUnlessClientError } from "../library/api";
import { taskKeys, tasksApi } from "./api";
import { BriefingSummary } from "./BriefingSummary";
import { EditableText } from "./fields";
import { TASKS_PATH, type TaskLocationState } from "./paths";
import { TaskActivity } from "./TaskActivity";
import { TaskChecklist } from "./TaskChecklist";
import { TaskHeader } from "./TaskHeader";
import { TaskMaterials } from "./TaskMaterials";
import { TaskSection } from "./TaskSection";
import { TaskSideInfo } from "./TaskSideInfo";
import type { TaskDetail } from "./types";
import { useTaskChanges } from "./use-task-changes";
import { useTaskOptions } from "./use-task-options";

const GONE = "Esta demanda não está mais disponível para você.";

/** `/midia/demandas/:id`: o cartão aberto, sobre a visão de onde a pessoa veio. */
export default function TaskSheet() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { state } = useLocation();
  const cameFromView = Boolean((state as TaskLocationState)?.background);
  const close = () => (cameFromView ? navigate(-1) : navigate(TASKS_PATH, { replace: true }));

  const query = useQuery({
    queryKey: taskKeys.detail(id),
    queryFn: () => tasksApi.get(id),
    retry: retryUnlessClientError,
  });
  const httpStatus = isAxiosError(query.error) ? query.error.response?.status : undefined;
  // 404: apagada, de outra pessoa ou de outra igreja. 400: o endereço não é o de uma demanda.
  const gone = httpStatus === 404 || httpStatus === 400;
  useEffect(() => {
    if (!gone) return;
    toast.error(GONE);
    void close();
    // Só a perda do acesso fecha; `close` muda a cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone]);

  return (
    <Sheet open onOpenChange={(open) => !open && void close()}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 p-0 sm:max-w-4xl"
        onEscapeKeyDown={(e) => {
          if ((e.target as Element).closest?.("[data-escape-undoes]")) e.preventDefault();
        }}
        // O foco no primeiro botão abriria a dica dele sozinha.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
      >
        {query.data && !gone ? (
          <OpenTask key={id} task={query.data} />
        ) : (
          <div className="p-6">
            <SheetTitle>Demanda</SheetTitle>
            <SheetDescription className="sr-only">Cartão da demanda</SheetDescription>
            {query.isError ? (
              <p role="alert" className="mt-4 text-sm text-destructive">
                {gone ? GONE : getApiErrorMessage(query.error)}
              </p>
            ) : (
              <p className="mt-4 text-sm text-muted-foreground">Carregando…</p>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function OpenTask({ task }: { task: TaskDetail }) {
  const changes = useTaskChanges(task.id);
  const options = useTaskOptions();
  const { canEdit } = task.permissions;
  return (
    <>
      <TaskHeader task={task} changes={changes} options={options} />
      <div className="grid flex-1 content-start gap-6 overflow-y-auto px-4 py-5 sm:px-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          {(task.description || canEdit) && (
            <TaskSection title="Descrição">
              <EditableText
                value={task.description ?? ""}
                label="Descrição"
                maxLength={10_000}
                multiline
                canEdit={canEdit}
                onSave={(description) => changes.update({ description: description || null })}
              >
                <p className="whitespace-pre-wrap break-words text-sm">
                  {task.description || <span className="text-muted-foreground">Sem descrição.</span>}
                </p>
              </EditableText>
            </TaskSection>
          )}
          {task.briefing && <BriefingSummary briefing={task.briefing} />}
          <TaskChecklist task={task} changes={changes} />
          <DeliverablesPanel task={task} />
          <TaskMaterials task={task} changes={changes} />
        </div>
        <div className="min-w-0 space-y-6">
          <TaskSideInfo task={task} changes={changes} options={options} />
          <TaskActivity task={task} changes={changes} team={options.team} />
        </div>
      </div>
    </>
  );
}
