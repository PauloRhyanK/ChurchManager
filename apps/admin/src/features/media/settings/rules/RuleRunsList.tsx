import { History } from "lucide-react";
import { Link } from "react-router-dom";
import { DataTable, StatusBadge, statusProps, usePagedQuery, type DataTableColumn } from "@/components/kit";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { formatDate } from "@/lib/format";
import { TASKS_PATH } from "../../tasks/paths";
import { ruleKeys, rulesApi } from "./api";
import { RULE_OUTCOME } from "./rule-form";
import type { RuleRun } from "./types";

const columnsFor = (linkTasks: boolean): DataTableColumn<RuleRun>[] => [
  {
    id: "task",
    header: "Demanda",
    primary: true,
    cell: (r) =>
      r.task.number === null ? (
        <span className="text-muted-foreground">Demanda apagada</span>
      ) : !linkTasks ? (
        <span className="font-medium">
          #{r.task.number} · {r.task.title}
        </span>
      ) : (
        <Link to={`${TASKS_PATH}/${r.task.id}`} className="font-medium hover:underline">
          #{r.task.number} · {r.task.title}
        </Link>
      ),
  },
  { id: "rule", header: "Regra", cell: (r) => r.rule.name || "—" },
  {
    id: "outcome",
    header: "Resultado",
    cell: (r) => (
      <div>
        <StatusBadge {...statusProps(RULE_OUTCOME, r.outcome)} />
        {r.detail && <p className="mt-1 text-xs text-muted-foreground">{r.detail}</p>}
      </div>
    ),
  },
  { id: "when", header: "Quando", cell: (r) => formatDate(r.createdAt, "datetime") },
];

/** "Últimas execuções": o que cada regra fez, da mais nova para a mais antiga. */
export function RuleRunsList() {
  // A tela da demanda pede o módulo Mídia; a coordenação pode não ter.
  const { can } = usePermissions();
  const table = usePagedQuery<RuleRun>({ queryKey: ruleKeys.runs, queryFn: rulesApi.runs, defaultLimit: 10, paramPrefix: "exec_" });
  return (
    <section className="space-y-3">
      <h2 className="font-semibold">Últimas execuções</h2>
      <DataTable {...table.tableProps} columns={columnsFor(can("MEDIA", "VIEW"))} rowKey={(r) => r.id} empty={{ icon: History, title: "Nenhuma regra rodou ainda" }} />
    </section>
  );
}
