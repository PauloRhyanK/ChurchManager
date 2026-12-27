import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Cake, ClipboardCheck, ExternalLink, HeartHandshake, MessageCircle } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { EmptyState, PageShell, PersonAvatar } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { formatDate, formatPhone } from "@/lib/format";
import { cellsApi } from "../shared/cells-api";
import { daysToBirthday, whatsappLink, whenLabel } from "../shared/helpers";
import { cellKeys, type MineCell } from "../shared/types";

function birthdayLabel(days: number | null): string | null {
  if (days === null || days > 30) return null;
  if (days === 0) return "Aniversário hoje";
  if (days === 1) return "Aniversário amanhã";
  return `Aniversário em ${days} dias`;
}

function CellCard({ cell, canEdit }: { cell: MineCell; canEdit: boolean }) {
  const navigate = useNavigate();
  const people = cell.participants
    .map((p) => ({ ...p, days: daysToBirthday(p.birthDate) }))
    .sort((a, b) => (a.days ?? 999) - (b.days ?? 999) || a.name.localeCompare(b.name, "pt-BR"));
  const upcoming = people.filter((p) => p.days !== null && p.days <= 30).length;

  return (
    <section className="space-y-4 rounded-xl border bg-card p-4" aria-label={cell.name}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold">{cell.name}</h2>
          <p className="text-sm text-muted-foreground">
            {whenLabel(cell)} · {cell.participantsCount} {cell.participantsCount === 1 ? "pessoa" : "pessoas"}
            {cell.myRole === "ASSISTANT" ? " · Você é auxiliar" : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild variant="outline" size="icon" title="Abrir a ficha da célula" aria-label="Abrir a ficha da célula">
            <Link to={`/celulas/${cell.id}`}>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
          {canEdit && (
            <Button className="gap-2" onClick={() => navigate(`/celulas/${cell.id}/frequencia/nova`)}>
              <ClipboardCheck className="h-4 w-4" aria-hidden="true" /> Lançar frequência
            </Button>
          )}
        </div>
      </header>

      {cell.overdue && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Relatório atrasado: falta lançar a reunião de {formatDate(cell.expectedDate)}.</span>
        </div>
      )}

      <div>
        <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
          Participantes
          {upcoming > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700">
              <Cake className="h-3 w-3" aria-hidden="true" /> {upcoming} aniversário{upcoming > 1 ? "s" : ""} no mês
            </span>
          )}
        </h3>
        {people.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ainda não há participantes. Adicione na ficha da célula.</p>
        ) : (
          <ul className="divide-y">
            {people.map((p) => {
              const wa = whatsappLink(p.phoneIsWhatsapp ? p.phone : null);
              const bday = birthdayLabel(p.days);
              return (
                <li key={p.memberId} className="flex items-center gap-3 py-2">
                  <PersonAvatar name={p.name} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{p.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {p.phone ? formatPhone(p.phone) : "Sem telefone"}
                      {p.birthDate ? ` · ${formatDate(p.birthDate, "dayMonth")}` : ""}
                    </p>
                  </div>
                  {bday && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-xs text-rose-700" title={bday}>
                      <Cake className="h-3 w-3" aria-hidden="true" />
                      <span className="hidden sm:inline">{bday}</span>
                      <span className="sm:hidden">{p.days === 0 ? "hoje" : `${p.days}d`}</span>
                    </span>
                  )}
                  {wa && (
                    <a
                      href={wa}
                      target="_blank"
                      rel="noreferrer"
                      title="Chamar no WhatsApp"
                      aria-label={`Chamar ${p.name} no WhatsApp`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-emerald-600 hover:bg-emerald-50"
                    >
                      <MessageCircle className="h-5 w-5" aria-hidden="true" />
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/** `/celulas/minha`: as células em que a pessoa é líder ou auxiliar. */
export default function MyCellPage() {
  const { can } = usePermissions();
  const q = useQuery({ queryKey: cellKeys.mine, queryFn: cellsApi.mine });
  const canEdit = can("CELLS", "EDIT");

  return (
    <PageShell title="Minha célula" description="Sua célula: frequência da semana, participantes e aniversários." icon={HeartHandshake}>
      {q.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : q.isError ? (
        <EmptyState title="Não foi possível carregar" description={getApiErrorMessage(q.error)} />
      ) : !q.data?.linked ? (
        <EmptyState
          title="Seu usuário ainda não está ligado a uma pessoa"
          description="Peça à secretaria para ligar seu acesso à sua ficha em Pessoas. Depois suas células aparecem aqui."
          icon={HeartHandshake}
        />
      ) : q.data.items.length === 0 ? (
        <EmptyState
          title="Você não lidera nenhuma célula"
          description="Quando você for cadastrado como líder ou auxiliar de uma célula, ela aparece aqui."
          icon={HeartHandshake}
          action={
            <Button asChild variant="outline">
              <Link to="/celulas">Ver todas as células</Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-6">
          {q.data.items.map((c) => (
            <CellCard key={c.id} cell={c} canEdit={canEdit} />
          ))}
        </div>
      )}
    </PageShell>
  );
}
