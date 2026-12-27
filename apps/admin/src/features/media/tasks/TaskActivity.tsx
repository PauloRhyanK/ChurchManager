import { useInfiniteQuery } from "@tanstack/react-query";
import { Loader2, SendHorizontal, Trash2 } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { ConfirmDialog, IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { getApiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { describeApprovalEvent } from "../approvals/approval-helpers";
import { activityText } from "./activity-text";
import { taskKeys, tasksApi } from "./api";
import { TaskSection } from "./TaskSection";
import type { TaskActivityItem, TaskDetail } from "./types";
import type { TaskChanges } from "./use-task-changes";
import type { TaskOptions } from "./use-task-options";

const BODY_MAX = 4000;

/** Conversa e histórico numa linha do tempo só, mais recente primeiro. */
export function TaskActivity({ task, changes, team }: { task: TaskDetail; changes: TaskChanges; team: TaskOptions["team"] }) {
  const [text, setText] = useState("");
  const [removing, setRemoving] = useState<TaskActivityItem | null>(null);
  const names = useMemo(() => new Map(team?.map((m) => [m.value, m.label] as const)), [team]);
  const query = useInfiniteQuery({
    queryKey: taskKeys.activity(task.id),
    queryFn: ({ pageParam }) => tasksApi.activity(task.id, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.limit < last.total ? last.page + 1 : undefined),
  });
  // Item novo empurra os demais: o mesmo pode vir em duas páginas.
  const items = [...new Map(query.data?.pages.flatMap((p) => p.items).map((i) => [i.id, i])).values()];

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || changes.saving) return;
    if (await changes.write(async () => void (await tasksApi.addComment(task.id, body)))) setText("");
  }

  return (
    <TaskSection title="Conversa e histórico">
      {task.permissions.canAct && (
        <form onSubmit={(e) => void send(e)} className="flex items-end gap-1">
          <Textarea
            aria-label="Escrever mensagem"
            placeholder="Escrever mensagem"
            rows={2}
            maxLength={BODY_MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void send();
            }}
          />
          <IconButton type="submit" icon={SendHorizontal} label="Enviar" disabled={!text.trim() || changes.saving} />
        </form>
      )}
      {query.isError && items.length === 0 && (
        <p role="alert" className="text-sm text-destructive">
          {getApiErrorMessage(query.error)}
        </p>
      )}
      <ul className="space-y-2">
        {items.map((item) =>
          item.type === "COMMENT" ? (
            <li key={item.id} className="rounded-lg bg-muted/60 p-2.5 text-sm">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="min-w-0 truncate font-medium text-foreground">{item.authorName}</span>
                <time dateTime={item.createdAt} className="flex-none">
                  {formatDate(item.createdAt, "datetime")}
                </time>
                {item.canDelete && (
                  <IconButton icon={Trash2} label="Apagar mensagem" className="-my-1 ml-auto h-7 w-7 flex-none" onClick={() => setRemoving(item)} />
                )}
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words">{item.body}</p>
            </li>
          ) : (
            <li key={item.id} className="px-1 text-xs text-muted-foreground">
              {describeApprovalEvent(item.kind ?? "", item.meta ?? null, item.authorName) ?? (
                <>
                  <span className="font-medium">{item.authorName}</span> · {activityText(item, names)}
                </>
              )}{" "}
              ·{" "}
              <time dateTime={item.createdAt}>{formatDate(item.createdAt, "datetime")}</time>
            </li>
          ),
        )}
      </ul>
      {query.hasNextPage && (
        <Button type="button" variant="ghost" size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
          {query.isFetchingNextPage && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          Carregar mais
        </Button>
      )}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Apagar mensagem?"
        description="Ela some da conversa para todos."
        confirmLabel="Apagar"
        destructive
        onConfirm={() => changes.write(() => tasksApi.removeComment(task.id, removing!.id))}
      />
    </TaskSection>
  );
}
