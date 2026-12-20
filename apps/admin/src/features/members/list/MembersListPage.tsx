import { useQuery } from "@tanstack/react-query";
import { CalendarPlus, Church, HeartHandshake, IdCard, UserPlus, Users, UsersRound } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useState } from "react";
import { IconButton, PageShell, StatGrid } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { membersApi } from "../shared/members-api";
import { memberKeys } from "../shared/types";
import { MembersTable } from "./MembersTable";
import { NewMemberSheet } from "./NewMemberSheet";

/** `/pessoas`: indicadores, filtros e a lista de pessoas. */
export default function MembersListPage() {
  const { can } = usePermissions();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const stats = useQuery({ queryKey: memberKeys.stats, queryFn: membersApi.stats });
  const s = stats.data;

  return (
    <PageShell
      title="Pessoas"
      description="Membros, congregados e visitantes da igreja."
      icon={Users}
      actions={
        <span className="inline-flex items-center gap-2">
          <IconButton icon={IdCard} label="Carteirinhas" onClick={() => navigate("/pessoas/carteirinhas")} />
          {can("MEMBERS", "EDIT") && (
            <Button className="gap-2" onClick={() => setCreating(true)}>
              <UserPlus className="h-4 w-4" aria-hidden="true" /> Nova pessoa
            </Button>
          )}
        </span>
      }
    >
      <StatGrid
        columns={4}
        loading={stats.isLoading}
        items={[
          { title: "Membros", value: String(s?.byStatus.MEMBER ?? 0), icon: Church, hint: "Pessoas na situação “Membro”." },
          {
            title: "Congregados",
            value: String(s?.byStatus.ATTENDEE ?? 0),
            icon: UsersRound,
            iconColor: "bg-sky-100 text-sky-700",
          },
          {
            title: "Visitantes (30 dias)",
            value: String(s?.visitorsLast30Days ?? 0),
            icon: CalendarPlus,
            iconColor: "bg-amber-100 text-amber-700",
            hint: "Visitantes cadastrados nos últimos 30 dias.",
            href: "/pessoas/visitantes",
          },
          {
            title: "Novos convertidos (90 dias)",
            value: String(s?.newConvertsLast90Days ?? 0),
            icon: HeartHandshake,
            iconColor: "bg-rose-100 text-rose-700",
            change: s ? `${s.newThisMonth} cadastros novos no mês` : undefined,
            changeType: "neutral",
            href: "/pessoas/visitantes?aba=convertidos",
          },
        ]}
      />
      <MembersTable />
      <NewMemberSheet open={creating} onOpenChange={setCreating} />
    </PageShell>
  );
}
