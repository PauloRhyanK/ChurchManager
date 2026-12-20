import { useQuery } from "@tanstack/react-query";
import { CalendarCheck, Ticket } from "lucide-react";
import { Link } from "react-router-dom";
import { EmptyState, StatusBadge, type StatusTone } from "@/components/kit";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { formatCents, formatDate } from "@/lib/format";

interface MemberEvents {
  registrations: { id: string; name: string; createdAt: string; eventId: string; eventTitle: string; eventDate: string }[];
  tickets: {
    id: string; holderName: string; status: string; checkedInAt: string | null; publicCode: string; ticketType: string;
    orderStatus: string; totalCents: number; eventId: string; eventTitle: string; eventDate: string;
  }[];
}

const TICKET: Record<string, { label: string; tone: StatusTone }> = {
  VALID: { label: "Válido", tone: "success" },
  USED: { label: "Usado", tone: "info" },
  CANCELLED: { label: "Cancelado", tone: "danger" },
  REFUNDED: { label: "Reembolsado", tone: "warning" },
};

/** Aba “Eventos” da ficha: inscrições e ingressos ligados à pessoa. */
export function EventsTab({ memberId }: { memberId: string }) {
  const q = useQuery({
    queryKey: ["members", "events", memberId],
    queryFn: async (): Promise<MemberEvents> => (await api.get(`/admin/tenants/me/members/${memberId}/events`)).data,
  });
  if (q.isLoading) return <Skeleton className="h-40 w-full rounded-xl" />;
  const d = q.data;
  if (q.isError || !d) return <EmptyState compact icon={CalendarCheck} title="Não foi possível carregar os eventos" />;
  if (!d.registrations.length && !d.tickets.length) {
    return (
      <EmptyState
        compact
        icon={CalendarCheck}
        title="Nenhuma inscrição ligada"
        description="Inscrições e ingressos entram aqui depois de ligados à ficha, em Duplicados e vínculos."
      />
    );
  }
  return (
    <div className="space-y-6">
      {!!d.registrations.length && (
        <section className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-medium"><CalendarCheck className="h-4 w-4" aria-hidden="true" /> Inscrições</h3>
          <ul className="divide-y rounded-md border">
            {d.registrations.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                <Link to={`/eventos/${r.eventId}`} className="font-medium hover:underline">{r.eventTitle}</Link>
                <span className="text-xs text-muted-foreground">{formatDate(r.eventDate)} · inscrito em {formatDate(r.createdAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!!d.tickets.length && (
        <section className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-medium"><Ticket className="h-4 w-4" aria-hidden="true" /> Ingressos</h3>
          <ul className="divide-y rounded-md border">
            {d.tickets.map((t) => {
              const s = TICKET[t.status] ?? { label: t.status, tone: "neutral" as StatusTone };
              return (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <div className="min-w-0">
                    <Link to={`/eventos/${t.eventId}`} className="block truncate font-medium hover:underline">{t.eventTitle}</Link>
                    <span className="text-xs text-muted-foreground">
                      {t.ticketType} · {t.holderName} · {formatDate(t.eventDate)} · {formatCents(t.totalCents)}
                      {t.checkedInAt ? ` · entrou em ${formatDate(t.checkedInAt, "datetime")}` : ""}
                    </span>
                  </div>
                  <StatusBadge label={s.label} tone={s.tone} />
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
