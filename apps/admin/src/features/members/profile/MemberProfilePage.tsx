import { useQuery } from "@tanstack/react-query";
import { CircleDollarSign, CalendarCheck, Church, HandHelping, History, ShieldCheck, UserRound, Users } from "lucide-react";
import { useParams } from "react-router-dom";
import { EmptyState, EntityTabs, PageShell } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { membersApi } from "../shared/members-api";
import { memberKeys } from "../shared/types";
import { ChurchLifeTab } from "./ChurchLifeTab";
import { DataTab } from "./DataTab";
import { FamilyTab } from "./FamilyTab";
import { MinistriesTab } from "./MinistriesTab";
import { PrivacyTab } from "./PrivacyTab";
import { ProfileHeader } from "./ProfileHeader";
import { TimelineTab } from "./TimelineTab";

/** `/pessoas/:id`: a ficha da pessoa, em abas. */
export default function MemberProfilePage() {
  const { id = "" } = useParams();
  const { can } = usePermissions();
  const canEdit = can("MEMBERS", "EDIT");
  const q = useQuery({ queryKey: memberKeys.detail(id), queryFn: () => membersApi.get(id), enabled: !!id });
  const member = q.data;
  const back = { to: "/pessoas", label: "Pessoas" };

  if (q.isLoading) {
    return (
      <PageShell title="Ficha" icon={UserRound} back={back}>
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </PageShell>
    );
  }
  if (q.isError || !member) {
    return (
      <PageShell title="Ficha" icon={UserRound} back={back}>
        <EmptyState
          title="Pessoa não encontrada"
          description="A ficha não existe ou você não tem acesso a ela."
          action={<Button size="sm" onClick={() => q.refetch()}>Tentar de novo</Button>}
        />
      </PageShell>
    );
  }

  return (
    <PageShell title={member.socialName || member.fullName} icon={UserRound} back={back}>
      <EntityTabs
        header={<ProfileHeader member={member} canEdit={canEdit} />}
        tabs={[
          { value: "dados", label: "Dados", icon: UserRound, content: <DataTab member={member} canEdit={canEdit} /> },
          {
            value: "familia",
            label: "Família",
            icon: Users,
            badge: member.relationships.length ? <span className="text-xs text-muted-foreground">{member.relationships.length}</span> : undefined,
            content: <FamilyTab member={member} canEdit={canEdit} />,
          },
          { value: "igreja", label: "Vida eclesiástica", icon: Church, content: <ChurchLifeTab member={member} canEdit={canEdit} /> },
          {
            value: "ministerios",
            label: "Ministérios",
            icon: HandHelping,
            badge: member.ministries.length ? <span className="text-xs text-muted-foreground">{member.ministries.length}</span> : undefined,
            content: <MinistriesTab member={member} canEdit={canEdit} />,
          },
          { value: "historico", label: "Linha do tempo", icon: History, content: <TimelineTab memberId={member.id} canEdit={canEdit} /> },
          { value: "privacidade", label: "Privacidade", icon: ShieldCheck, content: <PrivacyTab member={member} canEdit={canEdit} /> },
          {
            value: "contribuicoes",
            label: "Contribuições",
            icon: CircleDollarSign,
            content: <EmptyState icon={CircleDollarSign} title="Em breve" description="As contribuições desta pessoa vão aparecer aqui." compact />,
          },
          {
            value: "eventos",
            label: "Eventos",
            icon: CalendarCheck,
            content: <EmptyState icon={CalendarCheck} title="Em breve" description="As inscrições desta pessoa em eventos vão aparecer aqui." compact />,
          },
        ]}
      />
    </PageShell>
  );
}
