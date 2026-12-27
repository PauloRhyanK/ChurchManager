import type { ReactNode } from "react";
import { formatDate } from "@/lib/format";
import { ChannelsField, DayInput, OptionSelect } from "./fields";
import { MEDIA_CHANNEL_LABELS } from "./labels";
import type { TaskDetail } from "./types";
import type { TaskChanges } from "./use-task-changes";
import type { TaskOptions } from "./use-task-options";

/** Canais, ministério, evento e publicação prevista. Lista fora do alcance da pessoa esconde o campo (D8). */
export function TaskSideInfo({ task, changes, options }: { task: TaskDetail; changes: TaskChanges; options: TaskOptions }) {
  const { canEdit } = task.permissions;
  const nameIn = (list: TaskOptions["events"], id: string | null) => list?.find((o) => o.value === id)?.label ?? "—";
  return (
    <section aria-label="Dados da demanda" className="space-y-3">
      <Row label="Canais">
        {canEdit ? (
          <ChannelsField value={task.channels} disabled={changes.saving} onChange={(channels) => void changes.update({ channels })} />
        ) : (
          task.channels.map((c) => MEDIA_CHANNEL_LABELS[c]).join(", ") || "—"
        )}
      </Row>
      {options.ministries && (
        <Row label="Ministério" htmlFor="task-ministry">
          {canEdit ? (
            <OptionSelect
              id="task-ministry"
              value={task.ministryId ?? ""}
              options={options.ministries}
              emptyLabel="Nenhum"
              disabled={changes.saving}
              onChange={(id) => void changes.update({ ministryId: id || null })}
            />
          ) : (
            nameIn(options.ministries, task.ministryId)
          )}
        </Row>
      )}
      {options.events && (
        <Row label="Evento" htmlFor="task-event">
          {canEdit ? (
            <OptionSelect
              id="task-event"
              value={task.eventId ?? ""}
              options={options.events}
              emptyLabel="Nenhum"
              disabled={changes.saving}
              onChange={(id) => void changes.update({ eventId: id || null })}
            />
          ) : (
            nameIn(options.events, task.eventId)
          )}
        </Row>
      )}
      <Row label="Data de publicação" htmlFor="task-publish-date">
        {canEdit ? (
          <DayInput
            id="task-publish-date"
            value={task.publishDate}
            disabled={changes.saving}
            onSave={(publishDate) => void changes.update({ publishDate })}
          />
        ) : (
          formatDate(task.publishDate)
        )}
      </Row>
    </section>
  );
}

function Row({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="space-y-1 text-sm">
      <label htmlFor={htmlFor} className="block text-xs text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}
