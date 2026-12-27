import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarDays, ClipboardCheck, House, IdCard, Pencil, UsersRound } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { EmptyState, EntityTabs, IconButton, PageShell, StatusBadge, statusProps } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { CellFormSheet } from "../list/CellFormSheet";
import { cellsApi } from "../shared/cells-api";
import { whenLabel } from "../shared/helpers";
import { CELL_STATUS, cellKeys } from "../shared/types";
import { AttendanceGrid } from "./AttendanceGrid";
import { ParticipantsTab } from "./ParticipantsTab";
import { ProfileTab } from "./ProfileTab";

/** Ficha da célula em abas: Frequência · Participantes · Perfil · Planejamento (Onda 3). */
export default function CellDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [editing, setEditing] = useState(false);
  const q = useQuery({ queryKey: cellKeys.detail(id), queryFn: () => cellsApi.get(id) });
  const back = { to: "/celulas", label: "Células" };

  if (q.isLoading) {
    return (
      <PageShell title="Célula" back={back}>
        <Skeleton className="h-64 w-full" />
      </PageShell>
    );
  }
  if (q.isError || !q.data) {
    return (
      <PageShell title="Célula" back={back}>
        <EmptyState title="Célula não encontrada" description={getApiErrorMessage(q.error)} icon={House} />
      </PageShell>
    );
  }
  const cell = q.data;
  const canEdit = can("CELLS", "EDIT");
  const active = cell.status === "ACTIVE";

  return (
    <PageShell
      title={cell.name}
      description={`${whenLabel(cell)}${cell.nodePath.length ? ` · ${cell.nodePath.join(" › ")}` : ""}`}
      icon={House}
      back={back}
      actions={
        <span className="inline-flex items-center gap-2">
          <StatusBadge {...statusProps(CELL_STATUS, cell.status)} />
          {canEdit && <IconButton icon={Pencil} label="Editar célula" variant="outline" size="icon" onClick={() => setEditing(true)} />}
          {canEdit && active && (
            <Button className="gap-2" onClick={() => navigate(`/celulas/${cell.id}/frequencia/nova`)}>
              <ClipboardCheck className="h-4 w-4" aria-hidden="true" /> Lançar frequência
            </Button>
          )}
        </span>
      }
    >
      {cell.overdue && (
        <div role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Relatório atrasado: a reunião de {formatDate(cell.expectedDate)} ainda não foi lançada.
          </span>
        </div>
      )}
      <EntityTabs
        tabs={[
          { value: "frequencia", label: "Frequência", icon: ClipboardCheck, content: <AttendanceGrid cellId={cell.id} canEdit={canEdit && active} /> },
          {
            value: "participantes",
            label: "Participantes",
            icon: UsersRound,
            badge: cell.participantsCount,
            content: <ParticipantsTab cellId={cell.id} canEdit={canEdit} active={active} />,
          },
          { value: "perfil", label: "Perfil", icon: IdCard, content: <ProfileTab cell={cell} onEdit={() => setEditing(true)} /> },
          {
            value: "planejamento",
            label: "Planejamento",
            icon: CalendarDays,
            content: (
              <EmptyState
                title="Planejamento em breve"
                description="Calendário, papéis, recesso e submetas da célula chegam na próxima etapa."
                icon={CalendarDays}
                compact
              />
            ),
          },
        ]}
      />
      <CellFormSheet open={editing} onOpenChange={setEditing} cell={cell} canManage={cell.canManage} />
    </PageShell>
  );
}
