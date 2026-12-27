import { ApprovalsSection } from "./ApprovalsSection";
import { PeriodBar, useInsightsPeriod } from "./PeriodBar";
import { RequestsSection } from "./RequestsSection";
import { TasksSection } from "./TasksSection";

/** Indicadores da coordenação: um período para todos os blocos, e cada bloco carrega sozinho. */
export function InsightsTab() {
  const period = useInsightsPeriod();
  return (
    <div className="space-y-10">
      <PeriodBar {...period} />
      <RequestsSection params={period.state} />
      <TasksSection params={period.state} />
      <ApprovalsSection params={period.state} />
    </div>
  );
}
