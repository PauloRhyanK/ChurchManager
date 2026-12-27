import { BadgeCheck, CalendarCheck, Repeat, Timer } from "lucide-react";
import { StatGrid } from "@/components/kit";
import { EVEN_CARDS } from "../stat-cards";
import { useInsights } from "./api";
import { daysText, delta, numberText, rateText } from "./format";
import { Bars, InsightsTable, Section, col } from "./parts";
import type { ApprovalsInsights, ApproverType, InsightsParams } from "./types";

const APPROVERS: Record<ApproverType, string> = {
  REQUESTER: "Quem pediu",
  COORDINATION: "Coordenação",
  USER: "Pessoa indicada",
};

export function ApprovalsSection({ params }: { params: InsightsParams }) {
  const query = useInsights("approvals", params);
  return (
    <Section title="Aprovação" query={query}>
      {(d) => (
        <>
          <StatGrid
            className={EVEN_CARDS}
            items={[
              {
                title: "Rodadas por demanda",
                value: numberText(d.rounds.avg),
                icon: Repeat,
                hint: `Média de ${d.rounds.n} demandas entregues que passaram por aprovação.`,
                ...delta(d.rounds.avg, d.rounds.previousAvg, "down"),
              },
              {
                title: "Aprovadas de primeira",
                value: d.firstTime.rate === null ? "—" : rateText(d.firstTime.rate),
                icon: BadgeCheck,
                hint: `${d.firstTime.count} de ${d.rounds.n} demandas.`,
              },
              {
                title: "Tempo de resposta",
                value: daysText(d.responseTime.avgDays),
                icon: Timer,
                hint: `De quando a aprovação chega à pessoa até ela responder. Mediana: ${daysText(d.responseTime.medianDays)}.`,
                ...delta(d.responseTime.avgDays, d.responseTime.previousAvgDays, "down"),
              },
              {
                title: "Respondidas no prazo",
                value: d.onTime.rate === null ? "—" : rateText(d.onTime.rate),
                icon: CalendarCheck,
                hint: `${d.onTime.count} de ${d.onTime.n} respostas com prazo.`,
              },
            ]}
          />
          <div className="grid grid-cols-1 items-start gap-6 2xl:grid-cols-2">
            <Bars
              title="Quantas rodadas cada demanda levou"
              series="Demandas"
              data={[
                { label: "1 rodada", value: d.rounds.one },
                { label: "2 rodadas", value: d.rounds.two },
                { label: "3 ou mais", value: d.rounds.threeOrMore },
              ]}
              text={(v) => String(v ?? 0)}
            />
            <InsightsTable<ApprovalsInsights["byApproverType"][number]>
              title="Por tipo de aprovador"
              file="aprovacao-por-tipo"
              params={params}
              columns={[
                col.name("Aprovador", (r) => APPROVERS[r.approverType]),
                col.count("n", "Respostas", (r) => r.n),
                col.days("avgDays", "Tempo de resposta", (r) => r.avgDays),
                col.days("medianDays", "Mediana", (r) => r.medianDays),
              ]}
              rows={d.byApproverType}
              rowKey={(r) => r.approverType}
            />
          </div>
          <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
            <Fact label="Versões enviadas para aprovação" value={d.versionsSent.value} />
            <Fact label="Entregues sem aprovação registrada" value={d.noApproval} />
            <Fact label="Respostas: aprovado" value={d.decisions.approved} />
            <Fact label="Respostas: aprovado com ajuste" value={d.decisions.approvedWithNotes} />
            <Fact label="Respostas: pediu ajuste" value={d.decisions.changesRequested} />
            <Fact label="Respondidas pela coordenação no lugar da pessoa" value={d.onBehalf} />
          </dl>
        </>
      )}
    </Section>
  );
}

const Fact = ({ label, value }: { label: string; value: number }) => (
  <div className="flex items-baseline justify-between gap-4 border-b pb-2">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="font-medium tabular-nums">{value}</dd>
  </div>
);
