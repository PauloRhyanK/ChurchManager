import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Eye, HeartHandshake, UserCheck, UserPlus, UsersRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EntityTabs, IconButton, PageShell } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { toDateInputValue } from "@/lib/format";
import { MembersTable } from "../list/MembersTable";
import { NewMemberSheet } from "../list/NewMemberSheet";
import { membersApi } from "../shared/members-api";
import { memberKeys, type MemberListItem, type MemberStatus } from "../shared/types";

function ninetyDaysAgo() {
  return toDateInputValue(new Date(Date.now() - 90 * 86_400_000));
}

/** `/pessoas/visitantes`: visitantes e novos convertidos, com ação rápida de promoção. */
export default function VisitorsPage() {
  const { can } = usePermissions();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const promote = useMutation({
    mutationFn: ({ id, status }: { id: string; status: MemberStatus }) => membersApi.changeStatus(id, { status }),
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: memberKeys.all });
      toast.success(v.status === "MEMBER" ? "Agora é membro." : "Agora é congregado.");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  const actions = (m: MemberListItem) =>
    can("MEMBERS", "EDIT") && (
      <span className="inline-flex gap-1" onClick={(e) => e.stopPropagation()}>
        {m.status === "VISITOR" && (
          <IconButton
            icon={UsersRound}
            label="Tornar congregado"
            disabled={promote.isPending}
            onClick={() => promote.mutate({ id: m.id, status: "ATTENDEE" })}
          />
        )}
        {(m.status === "VISITOR" || m.status === "ATTENDEE") && (
          <IconButton
            icon={UserCheck}
            label="Tornar membro"
            disabled={promote.isPending}
            onClick={() => promote.mutate({ id: m.id, status: "MEMBER" })}
          />
        )}
      </span>
    );

  return (
    <PageShell
      title="Visitantes"
      description="Quem chegou há pouco: acompanhe e promova."
      icon={Eye}
      back={{ to: "/pessoas", label: "Pessoas" }}
      actions={
        can("MEMBERS", "EDIT") && (
          <Button className="gap-2" onClick={() => setCreating(true)}>
            <UserPlus className="h-4 w-4" aria-hidden="true" /> Novo visitante
          </Button>
        )
      }
    >
      <EntityTabs
        tabs={[
          {
            value: "visitantes",
            label: "Visitantes",
            icon: Eye,
            content: (
              <MembersTable
                paramPrefix="v_"
                defaultFilters={{ status: "VISITOR" }}
                rowActions={actions}
                emptyTitle="Nenhum visitante por aqui"
              />
            ),
          },
          {
            value: "convertidos",
            label: "Novos convertidos",
            icon: HeartHandshake,
            content: (
              <MembersTable
                paramPrefix="c_"
                defaultFilters={{ convertedSince: ninetyDaysAgo() }}
                hideStatusFilter
                rowActions={actions}
                emptyTitle="Nenhuma conversão nos últimos 90 dias"
              />
            ),
          },
        ]}
      />
      <NewMemberSheet open={creating} onOpenChange={setCreating} defaultStatus="VISITOR" />
    </PageShell>
  );
}
