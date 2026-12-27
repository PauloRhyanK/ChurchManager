import { useDroppable } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { cn } from "@/lib/utils";
import { MEDIA_TASK_STATUS } from "./labels";
import { MoveMenu } from "./MoveMenu";
import { TaskCard } from "./TaskCard";
import type { MediaTaskStatus, TaskBoardColumn, TaskCard as Card } from "./types";

/** Os cartões não abrem espaço durante o arraste: a linha mostra onde o cartão vai cair. */
const still = () => null;

interface BoardColumnProps {
  column: TaskBoardColumn;
  /** Há um cartão sendo arrastado e esta coluna não o aceita. */
  blocked: boolean;
  /** Onde o cartão cai aqui: depois deste (`null` = topo); `undefined` = não cai aqui. */
  dropAfter: string | null | undefined;
  /** Toque: sem arraste, com o menu "Mover para…". */
  touch: boolean;
  targetsOf: (card: Card) => MediaTaskStatus[];
  onOpen: (card: Card) => void;
  onMove: (card: Card, to: MediaTaskStatus) => void;
}

export function BoardColumn({ column, blocked, dropAfter, touch, targetsOf, onOpen, onMove }: BoardColumnProps) {
  const { status, cards, total } = column;
  const { label } = MEDIA_TASK_STATUS[status];
  const { setNodeRef } = useDroppable({ id: `column:${status}`, data: { status }, disabled: blocked });
  const line = <div aria-hidden="true" className="h-0.5 rounded-full bg-primary" />;
  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      className={cn("flex min-h-48 flex-col rounded-xl bg-muted/50 p-2 transition-opacity", blocked && "opacity-40")}
    >
      <h2 className="flex items-center justify-between px-1 pb-2 text-sm font-semibold">
        {label}
        <span className="text-xs font-normal tabular-nums text-muted-foreground">{total}</span>
      </h2>
      <SortableContext items={cards.map((c) => c.id)} strategy={still}>
        <div className="flex flex-1 flex-col gap-2">
          {dropAfter === null && line}
          {cards.map((card) => {
            const targets = targetsOf(card);
            return (
              <div key={card.id} className="flex flex-col gap-2">
                <TaskCard
                  card={card}
                  draggable={!touch && targets.length > 0}
                  dropDisabled={blocked}
                  onOpen={() => onOpen(card)}
                  menu={touch ? <MoveMenu targets={targets} onMove={(to) => onMove(card, to)} /> : undefined}
                />
                {dropAfter === card.id && line}
              </div>
            );
          })}
        </div>
      </SortableContext>
      {total > cards.length && (
        <p className="px-1 pt-2 text-xs text-muted-foreground">As {cards.length} mais recentes. O restante está na lista.</p>
      )}
    </section>
  );
}
