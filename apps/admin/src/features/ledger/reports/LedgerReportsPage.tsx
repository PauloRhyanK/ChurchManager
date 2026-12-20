import { BarChart3, FileSignature, type LucideIcon } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { PageShell } from "@/components/kit";
import AccountabilityReport from "./AccountabilityReport";
import { REPORT_LIST } from "./ReportViews";

const ALL_REPORTS: { id: string; title: string; description: string; icon: LucideIcon }[] = [
  ...REPORT_LIST,
  { id: "prestacao", title: "Prestação de contas", description: "Resumo para conselho e assembleia, com espaço para assinaturas.", icon: FileSignature },
];

/** Índice dos relatórios; o escolhido fica em `?r=`. Os filtros de cada um ficam na própria URL. */
export default function LedgerReportsPage() {
  const [params] = useSearchParams();
  const id = params.get("r");
  if (id === "prestacao") return <AccountabilityReport />;
  const report = REPORT_LIST.find((r) => r.id === id);
  if (report) {
    const View = report.view;
    return <View />;
  }
  return (
    <PageShell title="Relatórios financeiros" description="Escolha um relatório. Todos exportam e imprimem." icon={BarChart3}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {ALL_REPORTS.map((r) => (
          <Link
            key={r.id}
            to={`?r=${r.id}`}
            className="flex gap-3 rounded-xl border bg-card p-4 shadow-sm transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-primary/10 text-primary">
              <r.icon className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block font-semibold">{r.title}</span>
              <span className="block text-sm text-muted-foreground">{r.description}</span>
            </span>
          </Link>
        ))}
      </div>
    </PageShell>
  );
}
