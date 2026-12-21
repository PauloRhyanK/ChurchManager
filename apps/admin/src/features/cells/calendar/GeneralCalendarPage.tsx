import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Plane } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { EntityTabs, PageShell } from "@/components/kit";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { MonthCalendar } from "../planning/MonthCalendar";
import { monthWindow } from "../planning/calendar-utils";
import { RecessSection } from "../planning/RecessSection";
import { cellsApi } from "../shared/cells-api";
import { todayIso } from "../shared/helpers";
import { SelectField } from "@/features/members/shared/SelectField";
import { cellKeys } from "../shared/types";

/** `/celulas/calendario`: planejamentos, recessos e multiplicações de todas as células (ou de uma supervisão). */
export default function GeneralCalendarPage() {
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [nodeId, setNodeId] = useState("");
  const { gridStart, gridEnd } = monthWindow(month);
  const options = useQuery({ queryKey: cellKeys.options, queryFn: cellsApi.options, staleTime: 60_000 });
  const cal = useQuery({
    queryKey: [...cellKeys.generalCalendar, gridStart, gridEnd, nodeId],
    queryFn: () => cellsApi.generalCalendar(gridStart, gridEnd, nodeId),
  });
  const canManage = (cal.data?.canManage ?? false) && can("CELLS", "EDIT");
  const nodes = (options.data?.nodes ?? []).filter((n) => n.active).map((n) => ({ value: n.id, label: `${n.name} (${n.typeName})` }));

  return (
    <PageShell title="Calendário das células" description="Eventos de planejamento, recessos e multiplicações em um só lugar." icon={CalendarDays}>
      <EntityTabs
        tabs={[
          {
            value: "calendario",
            label: "Calendário",
            icon: CalendarDays,
            content: (
              <div className="space-y-3">
                {nodes.length > 0 && (
                  <div className="max-w-xs">
                    <SelectField value={nodeId} onChange={setNodeId} options={nodes} emptyLabel="Todas as redes e supervisões" placeholder="Rede ou supervisão" />
                  </div>
                )}
                <MonthCalendar
                  month={month}
                  onMonthChange={setMonth}
                  items={cal.data?.items ?? []}
                  loading={cal.isFetching}
                  showCell
                  onItemClick={(it) => it.cellId && it.kind !== "GENERAL_RECESS" && navigate(`/celulas/${it.cellId}?aba=planejamento`)}
                />
              </div>
            ),
          },
          {
            value: "recesso",
            label: "Recesso geral",
            icon: Plane,
            content: <RecessSection cellId={null} general canEdit={canManage} />,
          },
        ]}
      />
    </PageShell>
  );
}
