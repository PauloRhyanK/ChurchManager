import { ArrowRightLeft } from "lucide-react";
import { IconButton } from "@/components/kit";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MEDIA_TASK_STATUS } from "./labels";
import type { MediaTaskStatus } from "./types";

/** "Mover para…": no lugar do arraste, em tela de toque. */
export function MoveMenu({ targets, onMove }: { targets: MediaTaskStatus[]; onMove: (to: MediaTaskStatus) => void }) {
  if (targets.length === 0) return null;
  return (
    // O menu abre num portal, mas os cliques sobem pela árvore do React até o cartão.
    <div onClick={(e) => e.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton icon={ArrowRightLeft} label="Mover para…" className="-mr-2 -mt-1" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>Mover para…</DropdownMenuLabel>
          {targets.map((status) => (
            <DropdownMenuItem key={status} onSelect={() => onMove(status)}>
              {MEDIA_TASK_STATUS[status].label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
