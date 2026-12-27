import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { opsApi } from "./ops-api";
import { SCHEDULES_KEY } from "./labels";

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Histórico de alterações de um evento (quem fez o quê e quando). */
export function HistorySheet({ eventId, title, onClose }: { eventId: string | null; title?: string; onClose: () => void }) {
  const q = useQuery({ queryKey: [...SCHEDULES_KEY, "history", eventId], queryFn: () => opsApi.eventHistory(eventId!), enabled: !!eventId });
  return (
    <Sheet open={!!eventId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <History className="h-5 w-5" aria-hidden="true" />
            Histórico
          </SheetTitle>
          <SheetDescription>{title}</SheetDescription>
        </SheetHeader>
        {q.isLoading && <Skeleton className="mt-4 h-32" />}
        {q.data && q.data.length === 0 && <p className="mt-4 text-sm text-muted-foreground">Nenhuma alteração registrada.</p>}
        <ol className="mt-4 space-y-3 border-l pl-4">
          {(q.data ?? []).map((h) => (
            <li key={h.id} className="relative text-sm">
              <span className="absolute -left-[1.3rem] top-1.5 h-2 w-2 rounded-full bg-primary" aria-hidden="true" />
              <p>{h.description}</p>
              <p className="text-xs text-muted-foreground">
                {fmt(h.createdAt)}
                {h.actorName ? ` · ${h.actorName}` : ""}
              </p>
            </li>
          ))}
        </ol>
      </SheetContent>
    </Sheet>
  );
}
