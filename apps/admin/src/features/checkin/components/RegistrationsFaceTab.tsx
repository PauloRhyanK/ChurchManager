import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, ScanFace } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getApiErrorMessage } from "@/lib/api";
import { formatDateTime } from "@/features/events/lib/format";
import { FaceIdentifyDialog } from "@/features/members/face";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { checkInRegistration, faceCheckin, fetchEventRegistrations } from "@/features/checkin/api/checkin-api";

/** Inscritos do evento: presença manual ou por rosto (só entre quem está inscrito). */
export function RegistrationsFaceTab({ eventId }: { eventId: string }) {
  const qc = useQueryClient();
  const canFace = usePermissions().can("MEMBERS", "EDIT");
  const [open, setOpen] = useState(false);
  const regs = useQuery({ queryKey: ["checkin-registrations", eventId], queryFn: () => fetchEventRegistrations(eventId) });
  const items = regs.data ?? [];
  const candidates = Array.from(new Set(items.map((r) => r.memberId).filter((v): v is string => !!v)));

  function refresh() {
    void qc.invalidateQueries({ queryKey: ["checkin-registrations", eventId] });
    void qc.invalidateQueries({ queryKey: ["checkin-events"] });
  }
  const manual = useMutation({
    mutationFn: (id: string) => checkInRegistration(eventId, id),
    onSuccess: () => {
      toast.success("Presença registrada");
      refresh();
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  return (
    <div className="space-y-3">
      {canFace && (
        <Button className="gap-2" disabled={candidates.length === 0} onClick={() => setOpen(true)} title={candidates.length === 0 ? "Nenhum inscrito está ligado a uma pessoa" : "Marcar presença pelo rosto"}>
          <ScanFace className="h-4 w-4" aria-hidden="true" /> Reconhecer rosto
        </Button>
      )}
      {regs.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Carregando…
        </p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhuma inscrição neste evento.</p>
      ) : (
        <div className="divide-y rounded-lg border">
          {items.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <div className="truncate font-medium">{r.name}</div>
                <div className="text-xs text-muted-foreground">
                  {r.checkedInAt ? `Entrou ${formatDateTime(r.checkedInAt)}${r.checkedInVia === "FACE" ? " · por rosto" : ""}` : r.memberId ? "Inscrição ligada a uma pessoa" : "Sem ficha ligada"}
                </div>
              </div>
              {r.checkedInAt ? (
                <Badge className="gap-1 bg-emerald-600 hover:bg-emerald-600">
                  <CheckCircle2 className="h-3 w-3" /> Entrou
                </Badge>
              ) : (
                <Button size="sm" className="gap-1" disabled={manual.isPending} onClick={() => manual.mutate(r.id)}>
                  <CheckCircle2 className="h-4 w-4" /> Entrada
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      <FaceIdentifyDialog
        open={open}
        onOpenChange={setOpen}
        candidates={candidates}
        onIdentified={async (m, info) => {
          const r = await faceCheckin(eventId, { memberId: m.id, score: m.score, confirmed: info.confirmed });
          toast.success(r.alreadyCheckedIn ? `${m.name} já tinha entrado` : `Entrada registrada: ${m.name}`);
          refresh();
        }}
      />
    </div>
  );
}
