import {
  closestCenter,
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragMoveEvent,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { keepPreviousData, useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { EmptyState } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useIsMobile } from "@/hooks/use-mobile";
import { getApiErrorMessage } from "@/lib/api";
import { useMediaAccess } from "../access";
import { approvalKeys, approvalsApi } from "../approvals/api";
import { taskKeys, tasksApi, type PublishBody } from "./api";
import { allowedTargets, BOARD_COLUMNS, canApplyServerBoard, dropAnchor, moveCardLocally, needsReasonUpFront } from "./board-state";
import { BoardColumn } from "./BoardColumn";
import { MEDIA_TASK_STATUS } from "./labels";
import { TASKS_PATH, useOpenTask } from "./paths";
import { PublishDialog } from "./PublishDialog";
import { ReasonDialog } from "./ReasonDialog";
import { DraggedCard } from "./TaskCard";
import { FilterSwitch, TasksShell, TasksToolbar } from "./TasksToolbar";
import type { MediaTaskStatus, TaskBoard, TaskCard } from "./types";
import { useBoardFilters } from "./use-board-filters";

const REFRESH_MS = 30_000;
const GRID = "grid grid-cols-[repeat(6,minmax(220px,1fr))] gap-3";
const MOVE_KEY = ["media", "tasks", "move"];

type Move = { card: TaskCard; to: MediaTaskStatus; afterTaskId: string | null; reason?: string; publish?: PublishBody };
type Drop = { status: MediaTaskStatus; afterTaskId: string | null };

/** O cartão mais perto dentro da coluna sob o ponteiro; a própria coluna só quando está vazia. */
const nearestCard: CollisionDetection = (args) => {
  const isColumn = (id: string | number) => String(id).startsWith("column:");
  const statusOf = (c: (typeof args.droppableContainers)[number]) => c.data.current?.status as MediaTaskStatus;
  const cards = args.droppableContainers.filter((c) => !isColumn(c.id));
  if (!args.pointerCoordinates) {
    // Teclado: pula de cartão em cartão, e para a coluna só se não houver cartão nela.
    const filled = new Set(cards.map(statusOf));
    const stops = args.droppableContainers.filter((c) => !isColumn(c.id) || !filled.has(statusOf(c)));
    return closestCorners({ ...args, droppableContainers: stops });
  }
  const columns = args.droppableContainers.filter((c) => isColumn(c.id));
  const [hit] = pointerWithin({ ...args, droppableContainers: columns });
  if (!hit) return [];
  const status = String(hit.id).slice("column:".length);
  const inside = cards.filter((c) => statusOf(c) === status);
  return inside.length > 0 ? closestCenter({ ...args, droppableContainers: inside }) : [hit];
};

/** Tela de toque: arrastar disputaria com a rolagem. */
function useTouch(): boolean {
  const isMobile = useIsMobile();
  const [coarse] = useState(() => window.matchMedia("(pointer: coarse)").matches);
  return isMobile || coarse;
}

/** `/midia/demandas`: o quadro de seis colunas. */
export default function BoardPage() {
  const access = useMediaAccess();
  const touch = useTouch();
  const openTask = useOpenTask();
  const qc = useQueryClient();
  const filters = useBoardFilters();
  const key = useMemo(() => [...taskKeys.board, filters.query], [filters.query]);

  const [dragged, setDragged] = useState<TaskCard | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [asking, setAsking] = useState<Move | null>(null);
  const dragging = useRef(false);
  const pendingMoves = useIsMutating({ mutationKey: MOVE_KEY });
  const live = canApplyServerBoard({ dragging: dragged !== null, pendingMoves });

  const board = useQuery({
    queryKey: key,
    queryFn: () => tasksApi.board(filters.query),
    placeholderData: keepPreviousData,
    refetchInterval: live ? REFRESH_MS : false,
    refetchOnWindowFocus: live ? "always" : false,
    refetchOnReconnect: live,
  });

  const pending = useQuery({
    queryKey: approvalKeys.pending,
    queryFn: approvalsApi.pending,
    enabled: filters.toApprove,
    refetchInterval: live ? REFRESH_MS : false,
  });
  const loading = board.isPending || (filters.toApprove && pending.isPending);
  const failed = board.isError && !board.data ? board : filters.toApprove && pending.isError && !pending.data ? pending : null;

  /** Relê o quadro, se nada na tela estiver no meio do caminho. */
  function refresh(stillPending: number) {
    if (canApplyServerBoard({ dragging: dragging.current, pendingMoves: stillPending })) {
      void qc.invalidateQueries({ queryKey: taskKeys.all });
    }
  }

  const move = useMutation({
    mutationKey: MOVE_KEY,
    mutationFn: ({ card, to, afterTaskId, reason, publish }: Move) =>
      publish ? tasksApi.publish(card.id, publish) : tasksApi.move(card.id, { toStatus: to, afterTaskId, ...(reason ? { reason } : {}) }),
    onMutate: async ({ card, to, afterTaskId }) => {
      // Uma leitura em voo traria o quadro de antes do movimento.
      await qc.cancelQueries({ queryKey: taskKeys.board });
      const before = qc.getQueryData<TaskBoard>(key);
      if (before) qc.setQueryData(key, moveCardLocally(before, card.id, to, afterTaskId));
      return { before, key };
    },
    onError: (_err, _move, ctx) => {
      if (ctx?.before) qc.setQueryData(ctx.key, ctx.before);
    },
    // Ainda conta este movimento: os outros pendentes são os demais.
    onSettled: () => refresh(qc.isMutating({ mutationKey: MOVE_KEY }) - 1),
  });

  function requestMove(card: TaskCard, to: MediaTaskStatus, afterTaskId: string | null) {
    const wanted: Move = { card, to, afterTaskId };
    if (card.status !== to && (to === "PUBLISHED" || needsReasonUpFront(card.status, to))) return setAsking(wanted);
    move.mutateAsync(wanted).catch((err: unknown) => {
      // O tipo da peça tem aprovadores: a coordenação ainda pode aprovar à força, com o motivo.
      if (to === "APPROVED" && card.status !== to && isAxiosError(err) && err.response?.status === 400) setAsking(wanted);
      else toast.error(getApiErrorMessage(err));
    });
  }

  const columns = useMemo(() => {
    const all = board.data?.columns ?? [];
    if (!filters.toApprove) return all;
    const mine = new Set(pending.data?.map((p) => p.task.id));
    return all.map((column) => {
      const cards = column.cards.filter((c) => mine.has(c.id));
      return { ...column, cards, total: cards.length };
    });
  }, [board.data, filters.toApprove, pending.data]);
  // Quem só aprova não tem o cartão no quadro (nem os que os outros filtros escondem): vai direto à versão.
  const shown = new Set(columns.flatMap((c) => c.cards.map((card) => card.id)));
  const offBoard = filters.toApprove && !loading ? (pending.data ?? []).filter((p) => !shown.has(p.task.id)) : [];
  const idsOf = (status: MediaTaskStatus) => columns.find((c) => c.status === status)?.cards.map((c) => c.id) ?? [];

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /** Vale para `onDragMove` e `onDragOver`: quando o alvo muda, o primeiro ainda traz o anterior. */
  function trackDrop({ active, over }: DragMoveEvent) {
    const status = over?.data.current?.status as MediaTaskStatus | undefined;
    if (!over || !status) return setDrop(null);
    const cardId = String(active.id);
    const ids = idsOf(status);
    const overId = String(over.id).startsWith("column:") ? null : String(over.id);
    const box = active.rect.current.translated;
    const delta = box ? box.top + box.height / 2 - (over.rect.top + over.rect.height / 2) : 0;
    // Pelo teclado os dois centros coincidem: descendo na mesma coluna, cai depois.
    const down = ids.includes(cardId) && overId !== null && ids.indexOf(overId) > ids.indexOf(cardId);
    const afterTaskId = dropAnchor(ids, cardId, overId, Math.abs(delta) > 1 ? delta > 0 : down);
    setDrop((d) => (d?.status === status && d.afterTaskId === afterTaskId ? d : { status, afterTaskId }));
  }

  function endDrag(target: Drop | null) {
    const card = dragged;
    dragging.current = false;
    setDragged(null);
    setDrop(null);
    if (!card || !target) return refresh(pendingMoves);
    const ids = idsOf(card.status);
    const stayed = target.status === card.status && (ids[ids.indexOf(card.id) - 1] ?? null) === target.afterTaskId;
    if (stayed) return refresh(pendingMoves);
    requestMove(card, target.status, target.afterTaskId);
  }

  const targets = dragged ? allowedTargets(dragged, access) : BOARD_COLUMNS;

  return (
    <TasksShell view="board">
      <TasksToolbar state={filters}>
        <FilterSwitch label="Para eu aprovar" checked={filters.toApprove} onChange={filters.setToApprove} />
      </TasksToolbar>
      {offBoard.length > 0 && (
        <section aria-label="Também esperam a sua resposta" className="space-y-2 rounded-xl border bg-card p-3">
          <h2 className="text-sm font-semibold">Também esperam a sua resposta</h2>
          <ul className="space-y-1">
            {offBoard.map((p) => (
              <li key={p.stepId}>
                <Link to={`${TASKS_PATH}/${p.task.id}/versao/${p.deliverableId}`} className="text-sm text-primary underline underline-offset-2">
                  #{p.task.number} · {p.task.title} · v{p.version}
                </Link>
                {p.overdue && <span className="ml-2 text-xs text-destructive">Prazo vencido</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {failed ? (
        <EmptyState
          title="Não foi possível carregar o quadro"
          description={getApiErrorMessage(failed.error)}
          action={
            <Button size="sm" onClick={() => void failed.refetch()}>
              Tentar de novo
            </Button>
          }
        />
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={nearestCard}
          onDragStart={({ active }) => {
            dragging.current = true;
            void qc.cancelQueries({ queryKey: taskKeys.board });
            setDragged(columns.flatMap((c) => c.cards).find((c) => c.id === active.id) ?? null);
          }}
          onDragMove={trackDrop}
          onDragOver={trackDrop}
          onDragEnd={() => endDrag(drop)}
          onDragCancel={() => endDrag(null)}
        >
          {/* `relative`: sem ele, os textos `sr-only` das colunas da direita alargam a página inteira. */}
          <div className="relative -mx-4 overflow-x-auto px-4 pb-3 md:mx-0 md:px-0">
            <div className={GRID} aria-busy={loading}>
              {loading
                ? BOARD_COLUMNS.map((status) => <Skeleton key={status} className="h-64 rounded-xl" />)
                : columns.map((column) => (
                    <BoardColumn
                      key={column.status}
                      column={column}
                      blocked={!targets.includes(column.status)}
                      dropAfter={drop?.status === column.status ? drop.afterTaskId : undefined}
                      touch={touch}
                      targetsOf={(card) => allowedTargets(card, access)}
                      onOpen={(card) => openTask(card.id)}
                      onMove={(card, to) => requestMove(card, to, idsOf(to).filter((id) => id !== card.id).at(-1) ?? null)}
                    />
                  ))}
            </div>
          </div>
          {createPortal(<DragOverlay dropAnimation={null}>{dragged && <DraggedCard card={dragged} />}</DragOverlay>, document.body)}
        </DndContext>
      )}

      <PublishDialog
        open={asking?.to === "PUBLISHED"}
        onOpenChange={(open) => !open && setAsking(null)}
        onConfirm={(publish) => move.mutateAsync({ ...asking!, afterTaskId: null, publish })}
      />
      <ReasonDialog
        open={asking !== null && asking.to !== "PUBLISHED"}
        onOpenChange={(open) => !open && setAsking(null)}
        title={asking ? `Mover para ${MEDIA_TASK_STATUS[asking.to].label}` : ""}
        description="Este movimento é à força e fica no histórico como manual."
        confirmLabel="Mover"
        onConfirm={(reason) => move.mutateAsync({ ...asking!, reason })}
      />
    </TasksShell>
  );
}
