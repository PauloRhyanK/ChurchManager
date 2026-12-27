import { CalendarCheck, KanbanSquare, PackageCheck, Timer } from "lucide-react";
import { StatGrid } from "@/components/kit";
import { MEDIA_TASK_STATUS } from "../tasks/labels";
import { EVEN_CARDS } from "../stat-cards";
import { useInsights } from "./api";
import { daysText, delta, rateText } from "./format";
import { Bars, InsightsTable, Section, col } from "./parts";
import type { InsightsParams, TasksInsights } from "./types";

export function TasksSection({ params }: { params: InsightsParams }) {
  const query = useInsights("tasks", params);
  return (
    <Section title="Demandas" query={query}>
      {(d) => (
        <>
          <StatGrid
            className={EVEN_CARDS}
            items={[
              {
                title: "Entregues",
                value: String(d.delivered.value),
                icon: PackageCheck,
                hint: "Demandas aprovadas no período.",
                ...delta(d.delivered.value, d.delivered.previous, "up"),
              },
              {
                title: "Tempo de entrega",
                value: daysText(d.leadTime.avgDays),
                icon: Timer,
                hint: `Do pedido à aprovação, em média. Mediana: ${daysText(d.leadTime.medianDays)}. Só a produção: ${daysText(d.productionTime.avgDays)}.`,
                ...delta(d.leadTime.avgDays, d.leadTime.previousAvgDays, "down"),
              },
              {
                title: "No prazo",
                value: d.onTime.n === 0 ? "—" : rateText(d.onTime.rate),
                icon: CalendarCheck,
                hint: `${d.onTime.count} de ${d.onTime.n} entregues que tinham prazo.`,
                ...delta(d.onTime.rate, d.onTime.previousRate, "up", "rate"),
              },
              {
                title: "Abertas agora",
                value: String(d.openNow.total),
                icon: KanbanSquare,
                change: `${d.openNow.late} ${d.openNow.late === 1 ? "atrasada" : "atrasadas"}`,
                hint: `Aprovadas há mais de 7 dias sem publicar: ${d.openNow.approvedNotPublished}. No período: ${d.published} publicadas e ${d.canceled} canceladas.`,
              },
            ]}
          />
          <Bars
            title="Onde o tempo fica"
            series="Média de dias"
            horizontal
            data={d.timeInColumn.map((c) => ({ label: MEDIA_TASK_STATUS[c.status].label, value: c.avgDays }))}
            text={daysText}
            footer="Média de dias em cada coluna, nas demandas entregues no período."
          />
          <div className="grid grid-cols-1 items-start gap-6 2xl:grid-cols-2">
            <InsightsTable<TasksInsights["byPieceType"][number]>
              title="Por tipo de peça"
              file="demandas-por-tipo"
              params={params}
              columns={[
                col.name("Tipo de peça", (r) => r.name),
                col.count("delivered", "Entregues", (r) => r.delivered),
                col.days("avgDays", "Tempo de entrega", (r) => r.avgDays),
                {
                  ...col.rate<TasksInsights["byPieceType"][number]>("onTimeRate", "No prazo", (r) => r.onTimeRate),
                  // Sem taxa aqui é "nenhuma tinha prazo", não falta de casos.
                  print: (r) => (r.onTimeRate === null ? "—" : rateText(r.onTimeRate)),
                },
                col.decimal("avgRounds", "Rodadas", (r) => r.avgRounds),
              ]}
              rows={d.byPieceType}
              rowKey={(r) => r.pieceTypeId ?? "none"}
            />
            <InsightsTable<TasksInsights["byAssignee"][number]>
              title="Carga da equipe"
              file="carga-da-equipe"
              params={params}
              columns={[
                col.name("Pessoa", (r) => r.name),
                col.count("openNow", "Abertas agora", (r) => r.openNow),
                col.count("lateNow", "Atrasadas agora", (r) => r.lateNow),
                col.count("delivered", "Entregues", (r) => r.delivered),
              ]}
              rows={d.byAssignee}
              rowKey={(r) => r.userId}
            />
          </div>
        </>
      )}
    </Section>
  );
}
