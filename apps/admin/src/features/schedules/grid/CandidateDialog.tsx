import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { PersonAvatar } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { getApiErrorMessage } from "@/lib/api";
import { schedulesApi } from "../shared/api";
import { SCHEDULES_KEY } from "../shared/labels";
import type { Candidate } from "../shared/types";

function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function Row({ c, onPick }: { c: Candidate; onPick: (c: Candidate) => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onPick(c)}
        className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-muted"
      >
        <PersonAvatar name={c.name} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{c.name}</p>
          {c.warnings.length > 0 && (
            <p className="flex items-start gap-1 text-xs text-amber-700">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
              {c.warnings.map((w) => w.message).join("; ")}
            </p>
          )}
        </div>
        {c.priority != null && c.hasRole && <Badge variant="secondary">P{c.priority}</Badge>}
      </button>
    </li>
  );
}

/** "Selecionar voluntário": quem tem a função e está livre primeiro (por prioridade); depois os outros, com o aviso. */
export function CandidateDialog({
  slotId,
  title,
  onClose,
  onPick,
}: {
  slotId: string | null;
  title: string;
  onClose: () => void;
  onPick: (c: Candidate) => void;
}) {
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  useEffect(() => setQ(""), [slotId]);
  const query = useQuery({
    queryKey: [...SCHEDULES_KEY, "candidates", slotId, dq],
    queryFn: () => schedulesApi.candidates(slotId as string, dq),
    enabled: !!slotId,
  });
  return (
    <Dialog open={!!slotId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Escolher voluntário</DialogTitle>
          <DialogDescription>{title}</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar pelo nome" className="pl-9" aria-label="Buscar voluntário" />
        </div>
        {query.isLoading ? (
          <Skeleton className="h-32" />
        ) : query.error ? (
          <p className="text-sm text-destructive">{getApiErrorMessage(query.error)}</p>
        ) : (
          <div className="space-y-4">
            <section>
              <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Disponíveis</h3>
              {query.data?.available.length ? (
                <ul>{query.data.available.map((c) => <Row key={c.memberId} c={c} onPick={onPick} />)}</ul>
              ) : (
                <p className="text-sm text-muted-foreground">Ninguém livre com essa função.</p>
              )}
            </section>
            {!!query.data?.others.length && (
              <section>
                <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Outros (com aviso)</h3>
                <ul>{query.data.others.map((c) => <Row key={c.memberId} c={c} onPick={onPick} />)}</ul>
              </section>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
