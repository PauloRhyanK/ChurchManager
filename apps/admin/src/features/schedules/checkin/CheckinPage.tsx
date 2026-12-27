import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LogIn, LogOut, ScanFace, Undo2, UserCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { DateField, EmptyState, IconButton, PageShell, StatusBadge, statusProps } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { FaceIdentifyDialog } from "@/features/members/face";
import { getApiErrorMessage } from "@/lib/api";
import { toDateInputValue } from "@/lib/format";
import { cn } from "@/lib/utils";
import { opsApi } from "../shared/ops-api";
import { SCHEDULES_KEY, VOLUNTEERING_STATUS } from "../shared/labels";

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : null);

export default function CheckinPage() {
  const qc = useQueryClient();
  const perms = usePermissions();
  const canEdit = perms.can("SCHEDULES", "EDIT");
  // A identificação consulta os rostos cadastrados: a API exige editar Pessoas.
  const canUseFace = perms.can("MEMBERS", "EDIT");
  const [faceOpen, setFaceOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  const date = params.get("dia") ?? toDateInputValue(new Date());
  const setDate = (v: string) => setParams({ dia: v }, { replace: true });
  const [eventId, setEventId] = useState("");
  const events = useQuery({ queryKey: [...SCHEDULES_KEY, "checkin-events", date], queryFn: () => opsApi.checkinEvents(date) });
  useEffect(() => {
    const list = events.data?.items ?? [];
    if (!list.some((e) => e.id === eventId)) setEventId(list[0]?.id ?? "");
  }, [events.data, eventId]);
  const list = useQuery({
    queryKey: [...SCHEDULES_KEY, "checkin", eventId],
    queryFn: () => opsApi.checkinList(eventId),
    enabled: !!eventId,
    refetchInterval: 20000,
  });
  const mark = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "in" | "out" | "undo" }) => opsApi.checkinMark(id, action),
    onSuccess: () => qc.invalidateQueries({ queryKey: SCHEDULES_KEY }),
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const rows = list.data?.items ?? [];
  const present = rows.filter((r) => r.status === "PRESENT" || r.status === "CHECKED_OUT").length;
  const candidates = [...new Set(rows.filter((r) => r.status !== "NOT_NOTIFIED").map((r) => r.memberId))];
  const faceLabel = !canUseFace
    ? "Reconhecer pelo rosto exige permissão para editar Pessoas. Marque a presença na lista."
    : candidates.length === 0
      ? "Ninguém com escala ativa para reconhecer"
      : "Identificar pelo rosto";

  return (
    <PageShell
      title="Check-in"
      icon={UserCheck}
      back={{ to: "/escalas", label: "Escalas" }}
      description="Marque quem chegou e quem saiu no dia do evento."
      actions={
        canEdit && (
          <IconButton icon={ScanFace} label={faceLabel} variant="outline" disabled={!canUseFace || candidates.length === 0} onClick={() => setFaceOpen(true)} />
        )
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-44">
          <DateField value={date} onChange={(v) => v && setDate(v)} aria-label="Dia" />
        </div>
        {(events.data?.items ?? []).map((e) => (
          <Button key={e.id} size="sm" variant={e.id === eventId ? "default" : "outline"} onClick={() => setEventId(e.id)}>
            {e.time} · {e.name}
            <span className="ml-2 text-xs opacity-80">
              {e.present + e.checkedOut}/{e.total}
            </span>
          </Button>
        ))}
      </div>
      {events.isLoading && <Skeleton className="h-24" />}
      {events.data && events.data.items.length === 0 && (
        <EmptyState icon={UserCheck} title="Nenhum evento com escala neste dia" description="Troque o dia ou monte a escala do evento." />
      )}
      {list.data && (
        <>
          <p className="text-sm text-muted-foreground">
            {list.data.event.name} · {present} de {rows.length} presentes
          </p>
          <div className="space-y-2">
            {rows.map((r) => (
              <Card key={r.id}>
                <CardContent className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="truncate text-sm font-medium">{r.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {r.ministryName} · {r.roleName}
                      {r.checkinAt ? ` · chegou ${time(r.checkinAt)}` : ""}
                      {r.checkoutAt ? ` · saiu ${time(r.checkoutAt)}` : ""}
                    </p>
                  </div>
                  <StatusBadge {...statusProps(VOLUNTEERING_STATUS, r.status)} className={cn(r.status === "NOT_NOTIFIED" && "opacity-70")} />
                  {canEdit && (
                    <>
                      {r.status !== "PRESENT" && r.status !== "CHECKED_OUT" && (
                        <IconButton icon={LogIn} label="Marcar presença" variant="outline" disabled={mark.isPending || r.status === "NOT_NOTIFIED"} onClick={() => mark.mutate({ id: r.id, action: "in" })} />
                      )}
                      {r.status === "PRESENT" && <IconButton icon={LogOut} label="Marcar saída" variant="outline" disabled={mark.isPending} onClick={() => mark.mutate({ id: r.id, action: "out" })} />}
                      {(r.status === "PRESENT" || r.status === "CHECKED_OUT") && (
                        <IconButton icon={Undo2} label="Desfazer" disabled={mark.isPending} onClick={() => mark.mutate({ id: r.id, action: "undo" })} />
                      )}
                    </>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}
      <FaceIdentifyDialog
        open={faceOpen}
        onOpenChange={setFaceOpen}
        title="Check-in pelo rosto"
        description="Só reconhece quem está escalado neste evento. A câmera roda neste aparelho; nenhuma imagem é guardada."
        candidates={candidates}
        continuous
        onIdentified={async (m, info) => {
          // Escolha pelo nome não é uso do rosto: marca a presença sem registrar reconhecimento.
          await opsApi.checkinByMember(eventId, m.id, info.manual ? undefined : { score: m.score, confirmed: info.confirmed });
          void qc.invalidateQueries({ queryKey: SCHEDULES_KEY });
        }}
      />
    </PageShell>
  );
}
