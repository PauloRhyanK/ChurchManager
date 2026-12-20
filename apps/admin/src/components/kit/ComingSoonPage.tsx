import { Construction, type LucideIcon } from "lucide-react";
import { EmptyState } from "./EmptyState";
import { PageShell, type PageShellProps } from "./PageShell";

export interface ComingSoonPageProps {
  title: string;
  /** O que a tela vai fazer, em uma frase. */
  description?: string;
  icon?: LucideIcon;
  back?: PageShellProps["back"];
}

/** Marcador de tela ainda não construída. Cada fluxo troca o seu por a tela real. */
export function ComingSoonPage({ title, description, icon, back }: ComingSoonPageProps) {
  return (
    <PageShell title={title} icon={icon} back={back}>
      <EmptyState
        icon={Construction}
        title="Em construção"
        description={description ?? "Esta tela ainda está sendo preparada."}
      />
    </PageShell>
  );
}
