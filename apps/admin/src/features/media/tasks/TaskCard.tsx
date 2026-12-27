import { useSortable } from "@dnd-kit/sortable";
import { AlertTriangle, BadgeCheck, CheckSquare, ClipboardList, Flame, MessageSquare } from "lucide-react";
import type { ReactNode } from "react";
import { PersonAvatar, StatusBadge } from "@/components/kit";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DUE_STATE } from "./labels";
import type { TaskCard as Card } from "./types";

/** Selo do prazo: a data e a cor da situação; o rótulo da situação vai na dica e no leitor de tela. */
export function DueBadge({ dueDate, dueState }: Pick<Card, "dueDate" | "dueState">) {
  if (!dueDate) return null;
  if (dueState === "NONE") return null;
  const { label, tone } = DUE_STATE[dueState];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span aria-label={`Prazo ${formatDate(dueDate)}: ${label}`}>
          <StatusBadge label={formatDate(dueDate, "dayMonth")} tone={tone} />
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function UrgentBadge() {
  return <StatusBadge label="Urgente" tone="danger" icon={Flame} />;
}

function CardBody({ card, menu }: { card: Card; menu?: ReactNode }) {
  const { checklist, assignee } = card;
  return (
    <>
      {card.thumbUrl && <img src={card.thumbUrl} alt="" loading="lazy" className="mb-2 aspect-video w-full rounded-md object-cover" />}
      <div className="flex items-start justify-between gap-1">
        <div className="min-w-0">
          <button type="button" className="line-clamp-3 break-words text-left text-sm font-medium hover:underline">
            {card.title}
          </button>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            #{card.number}
            {card.pieceTypeName && ` · ${card.pieceTypeName}`}
          </p>
        </div>
        {menu}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {card.urgent && <UrgentBadge />}
        <DueBadge dueDate={card.dueDate} dueState={card.dueState} />
        {card.approval && <ApprovalMark approval={card.approval} />}
        {checklist.total > 0 && (
          <Counter icon={CheckSquare} label="Checklist" value={`${checklist.done}/${checklist.total}`} />
        )}
        {card.commentCount > 0 && <Counter icon={MessageSquare} label="Mensagens" value={String(card.commentCount)} />}
        {assignee && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="ml-auto">
                <PersonAvatar name={assignee.name} size="xs" />
              </span>
            </TooltipTrigger>
            <TooltipContent>{assignee.name}</TooltipContent>
          </Tooltip>
        )}
      </div>
    </>
  );
}

/** Versão em aprovação e a etapa aberta; o alerta aparece quando já houve rodadas demais. */
function ApprovalMark({ approval }: { approval: NonNullable<Card["approval"]> }) {
  const { version, stepOrder, stepCount, roundsAlert } = approval;
  return (
    <>
      <Counter icon={BadgeCheck} label="Aprovação" value={`v${version} · ${stepOrder} de ${stepCount}`} />
      {roundsAlert && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span role="img" aria-label="Muitas rodadas" className="text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </TooltipTrigger>
          <TooltipContent>Muitas rodadas</TooltipContent>
        </Tooltip>
      )}
    </>
  );
}

function Counter({ icon: Icon, label, value }: { icon: typeof ClipboardList; label: string; value: string }) {
  return (
    <span className="inline-flex items-center gap-1 tabular-nums" title={label}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="sr-only">{label}: </span>
      {value}
    </span>
  );
}

const SHAPE = "rounded-lg border bg-card p-3 shadow-sm";

interface TaskCardProps {
  card: Card;
  onOpen: () => void;
  /** Sem arraste: `menu` é o "Mover para…". */
  draggable: boolean;
  /** A coluna não recebe o cartão que está sendo arrastado. */
  dropDisabled: boolean;
  menu?: ReactNode;
}

/** Cartão do quadro: arrasta inteiro, e o clique abre. */
export function TaskCard({ card, onOpen, draggable, dropDisabled, menu }: TaskCardProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useSortable({
    id: card.id,
    data: { status: card.status },
    disabled: { draggable: !draggable, droppable: dropDisabled },
  });
  const drag = draggable ? { ...attributes, ...listeners, "aria-roledescription": "cartão arrastável" } : {};
  return (
    <div
      ref={(node) => {
        setNodeRef(node);
        // Enter no título abre o cartão; só com o foco no cartão o teclado arrasta.
        setActivatorNodeRef(node);
      }}
      {...drag}
      role="group"
      aria-label={`Demanda ${card.number}: ${card.title}`}
      onClick={onOpen}
      className={cn(SHAPE, "cursor-pointer hover:border-primary/40", isDragging && "opacity-40")}
    >
      <CardBody card={card} menu={menu} />
    </div>
  );
}

/** O cartão que segue o ponteiro. */
export function DraggedCard({ card }: { card: Card }) {
  return (
    <div className={cn(SHAPE, "rotate-1 cursor-grabbing shadow-lg")}>
      <CardBody card={card} />
    </div>
  );
}
