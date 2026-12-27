import { Button } from "@/components/ui/button";
import { StatusBadge, statusProps } from "@/components/kit";
import { formatDate } from "@/lib/format";
import { MEDIA_TASK_STATUS } from "../../requests/labels";
import type { TrackingView } from "../../requests/types";

export function TrackingItemRow({ item, requestStatus }: { item: TrackingView["items"][number]; requestStatus: TrackingView["status"] }) {
  // Sem tarefa: só "aguardando" enquanto o pedido ainda não foi decidido.
  const waiting = requestStatus === "RECEIVED" || requestStatus === "NEEDS_INFO";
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
        <div className="flex flex-none flex-col items-end gap-1.5">
          <StatusBadge {...statusProps(MEDIA_TASK_STATUS, item.task.status)} />
          {item.task.approvalUrl ? (
            <Button asChild size="sm">
              <a href={item.task.approvalUrl}>Aprovar</a>
            </Button>
          ) : (
            item.task.status === "IN_APPROVAL" && <span className="text-xs text-muted-foreground">Aguardando aprovação</span>
          )}
        </div>
      ) : (
        <span className="text-sm text-muted-foreground">{waiting ? "Aguardando a equipe" : "Não entrou na produção"}</span>
      )}
    </li>
  );
}
