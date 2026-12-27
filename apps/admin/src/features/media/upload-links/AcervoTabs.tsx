import { useQuery } from "@tanstack/react-query";
import { FolderOpen, Inbox, Link2 } from "lucide-react";
import { Link } from "react-router-dom";
import { StatusBadge } from "@/components/kit";
import { cn } from "@/lib/utils";
import { uploadLinkKeys, uploadLinksApi } from "./api";

const TABS = [
  { key: "arquivos", to: "/midia/acervo", label: "Arquivos", icon: FolderOpen },
  { key: "recebidos", to: "/midia/acervo/recebidos", label: "Recebidos", icon: Inbox },
  { key: "links", to: "/midia/acervo/links", label: "Links de envio", icon: Link2 },
] as const;

/** Abas do acervo; cada uma é uma página. "Recebidos" traz a contagem do que espera moderação. */
export function AcervoTabs({ active }: { active: (typeof TABS)[number]["key"] }) {
  const inReview = useQuery({ queryKey: uploadLinkKeys.inReview, queryFn: uploadLinksApi.inReviewCount }).data ?? 0;
  return (
    <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
      <nav aria-label="Acervo" className="flex w-max gap-1 rounded-xl bg-muted p-1 text-muted-foreground">
        {TABS.map(({ key, to, label, icon: Icon }) => (
          <Link
            key={key}
            to={to}
            aria-current={key === active ? "page" : undefined}
            className={cn(
              "inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors hover:text-foreground",
              key === active && "bg-background text-foreground shadow-sm",
            )}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {label}
            {key === "recebidos" && inReview > 0 && <StatusBadge label={inReview.toLocaleString("pt-BR")} tone="warning" />}
          </Link>
        ))}
      </nav>
    </div>
  );
}
