import { StatusBadge, statusProps } from "@/components/kit";
import { formatDate } from "@/lib/format";
import { MEDIA_TASK_STATUS } from "../../requests/labels";
import type { TrackingView } from "../../requests/types";

export function TrackingItemRow({ item }: { item: TrackingView["items"][number] }) {
  return (
    <li className="flex items-start justify-between gap-3 rounded-lg border bg-card px-3 py-2.5">
      <div className="min-w-0">
        <p className="font-medium">
          {item.pieceType}
          {item.quantity > 1 && <span className="ml-1.5 text-sm font-normal text-muted-foreground">× {item.quantity}</span>}
        </p>
        {item.task?.dueDate && <p className="text-xs text-muted-foreground">Previsto para {formatDate(item.task.dueDate)}</p>}
      </div>
      {item.task ? (
        <StatusBadge {...statusProps(MEDIA_TASK_STATUS, item.task.status)} />
      ) : (
        <span className="text-sm text-muted-foreground">Aguardando a equipe</span>
      )}
    </li>
  );
}
