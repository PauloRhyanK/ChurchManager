import { Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ConfirmDialog, IconButton } from "@/components/kit";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { tasksApi } from "./api";
import { TaskSection } from "./TaskSection";
import type { ChecklistItem, TaskDetail } from "./types";
import type { TaskChanges } from "./use-task-changes";

const MAX_ITEMS = 30;

export function TaskChecklist({ task, changes }: { task: TaskDetail; changes: TaskChanges }) {
  const { id, checklist } = task;
  const { canAct } = task.permissions;
  const [text, setText] = useState("");
  const [removing, setRemoving] = useState<ChecklistItem | null>(null);
  if (checklist.length === 0 && !canAct) return null;

  async function add(e: FormEvent) {
    e.preventDefault();
    const item = text.trim();
    if (!item || changes.saving) return;
    if (await changes.write(async () => ({ checklist: await tasksApi.addChecklistItem(id, item) }))) setText("");
  }

  return (
    <TaskSection
      title="Checklist"
      action={
        checklist.length > 0 && (
          <span className="text-xs tabular-nums text-muted-foreground">
            {checklist.filter((i) => i.done).length}/{checklist.length}
          </span>
        )
      }
    >
      <ul className="space-y-1">
        {checklist.map((item) => (
          <li key={item.id} className="group flex items-center gap-2">
            <label className="flex min-w-0 flex-1 items-start gap-2 py-1 text-sm">
              <Checkbox
                className="mt-0.5"
                checked={item.done}
                disabled={!canAct || changes.saving}
                onCheckedChange={(on) =>
                  void changes.write(async () => ({ checklist: await tasksApi.updateChecklistItem(id, item.id, on === true) }))
                }
              />
              <span className={cn("min-w-0 break-words", item.done && "text-muted-foreground line-through")}>{item.text}</span>
            </label>
            {canAct && (
              <IconButton icon={Trash2} label={`Apagar ${item.text}`} className="h-7 w-7 flex-none text-muted-foreground" onClick={() => setRemoving(item)} />
            )}
          </li>
        ))}
      </ul>
      {canAct && checklist.length < MAX_ITEMS && (
        <form onSubmit={(e) => void add(e)} className="flex items-center gap-1">
          <Input aria-label="Novo item do checklist" placeholder="Novo item" maxLength={255} value={text} onChange={(e) => setText(e.target.value)} />
          <IconButton type="submit" icon={Plus} label="Adicionar item" disabled={!text.trim() || changes.saving} />
        </form>
      )}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Apagar item do checklist?"
        description={removing?.text}
        confirmLabel="Apagar"
        destructive
        onConfirm={() => changes.write(async () => ({ checklist: await tasksApi.removeChecklistItem(id, removing!.id) }))}
      />
    </TaskSection>
  );
}
