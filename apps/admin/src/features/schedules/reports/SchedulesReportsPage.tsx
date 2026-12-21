import { useQuery } from "@tanstack/react-query";
import { BarChart3 } from "lucide-react";
import { useState } from "react";
import { FilterBar, PageShell, ReportPage, type ReportColumn } from "@/components/kit";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { monthRange, type DateRange } from "@/lib/format";
import { schedulesApi } from "../shared/api";
import { opsApi } from "../shared/ops-api";
import { SCHEDULES_KEY } from "../shared/labels";
import type { MinistryReportRow, ReportCounts, VolunteerReportRow } from "../shared/ops-types";

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : 0);

function countColumns<T extends ReportCounts>(): ReportColumn<T>[] {
  return [
    { id: "scheduled", header: "Escalas", value: (r) => r.scheduled, align: "right", width: 9 },
    { id: "confirmed", header: "Confirmações", value: (r) => r.confirmed, align: "right", width: 13 },
    { id: "declined", header: "Recusas", value: (r) => r.declined, align: "right", width: 9 },
    { id: "swaps", header: "Trocas", value: (r) => r.swaps, align: "right", width: 8 },
    { id: "present", header: "Presenças", value: (r) => r.present, align: "right", width: 10 },
    { id: "absent", header: "Faltas", value: (r) => r.absent, align: "right", width: 8 },
    { id: "rate", header: "% presença", value: (r) => pct(r.present, r.present + r.absent), align: "right", width: 11 },
  ];
}

export default function SchedulesReportsPage() {
  const [tab, setTab] = useState("volunteers");
  const [range, setRange] = useState<DateRange>(monthRange(0));
  const [ministryId, setMinistryId] = useState("");
  const ministries = useQuery({ queryKey: [...SCHEDULES_KEY, "ministries"], queryFn: schedulesApi.ministries });
  const params = { from: range.from, to: range.to, ministryId: ministryId || undefined };
  const ready = !!range.from && !!range.to;
  const vols = useQuery({ queryKey: [...SCHEDULES_KEY, "rep-vol", params], queryFn: () => opsApi.reportVolunteers({ ...params, from: range.from, to: range.to }), enabled: ready && tab === "volunteers" });
  const mins = useQuery({ queryKey: [...SCHEDULES_KEY, "rep-min", params], queryFn: () => opsApi.reportMinistries({ ...params, from: range.from, to: range.to }), enabled: ready && tab === "ministries" });

  const filters = (
    <FilterBar
      period={{ value: range, onChange: setRange }}
      selects={[
        {
          key: "ministerio",
          label: "Ministério",
          value: ministryId,
          options: (ministries.data ?? []).map((m) => ({ value: m.id, label: m.name })),
          onChange: setMinistryId,
        },
      ]}
    />
  );
  const sub = `${range.from.split("-").reverse().join("/")} a ${range.to.split("-").reverse().join("/")}`;
  const volCols: ReportColumn<VolunteerReportRow>[] = [{ id: "name", header: "Voluntário", value: (r) => r.name, width: 28 }, ...countColumns<VolunteerReportRow>()];
  const minCols: ReportColumn<MinistryReportRow>[] = [
    { id: "name", header: "Ministério", value: (r) => r.name, width: 28 },
    { id: "volunteers", header: "Voluntários", value: (r) => r.volunteers, align: "right", width: 12 },
    ...countColumns<MinistryReportRow>(),
  ];

  return (
    <PageShell title="Relatórios de escalas" icon={BarChart3} back={{ to: "/escalas", label: "Escalas" }} description="Participação por voluntário e por ministério. Falta = escalado, evento passado e sem presença marcada.">
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="volunteers">Por voluntário</TabsTrigger>
          <TabsTrigger value="ministries">Por ministério</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === "volunteers" ? (
        <ReportPage
          bare
          title="Participação por voluntário"
          filters={filters}
          columns={volCols}
          rows={vols.data}
          rowKey={(r) => r.memberId}
          isLoading={vols.isLoading}
          error={vols.error}
          onRetry={() => vols.refetch()}
          fileName={`escalas-voluntarios-${range.from}-${range.to}`}
          printSubtitle={sub}
          emptyText="Ninguém foi escalado no período."
        />
      ) : (
        <ReportPage
          bare
          title="Participação por ministério"
          filters={filters}
          columns={minCols}
          rows={mins.data}
          rowKey={(r) => r.ministryId}
          isLoading={mins.isLoading}
          error={mins.error}
          onRetry={() => mins.refetch()}
          fileName={`escalas-ministerios-${range.from}-${range.to}`}
          printSubtitle={sub}
          emptyText="Nenhum ministério com escala no período."
        />
      )}
    </PageShell>
  );
}
