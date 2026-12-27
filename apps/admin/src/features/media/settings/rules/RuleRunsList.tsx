import { History } from "lucide-react";
import { Link } from "react-router-dom";
import { DataTable, StatusBadge, statusProps, usePagedQuery, type DataTableColumn } from "@/components/kit";
import { formatDate } from "@/lib/format";
import { TASKS_PATH } from "../../tasks/paths";
import { ruleKeys, rulesApi } from "./api";
import { RULE_OUTCOME } from "./rule-form";
import type { RuleRun } from "./types";

const columns: DataTableColumn<RuleRun>[] = [
  {
    id: "task",
    header: "Demanda",
    primary: true,
    cell: (r) =>
      r.task.number === null ? (
        <span className="text-muted-foreground">Demanda apagada</span>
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
  const table = usePagedQuery<RuleRun>({ queryKey: ruleKeys.runs, queryFn: rulesApi.runs, defaultLimit: 10, paramPrefix: "exec_" });
  return (
    <section className="space-y-3">
      <h2 className="font-semibold">Últimas execuções</h2>
      <DataTable {...table.tableProps} columns={columns} rowKey={(r) => r.id} empty={{ icon: History, title: "Nenhuma regra rodou ainda" }} />
    </section>
  );
}
