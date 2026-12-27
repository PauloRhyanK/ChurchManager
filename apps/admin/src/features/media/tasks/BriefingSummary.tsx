import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AssetThumbs } from "./AssetThumbs";
import { Fact, TaskSection } from "./TaskSection";
import type { TaskBriefing } from "./types";

/** O que o solicitante pediu; o resto do briefing abre sob demanda. */
export function BriefingSummary({ briefing }: { briefing: TaskBriefing }) {
  const { can } = usePermissions();
  const [open, setOpen] = useState(false);
  const number = `Pedido #${briefing.number}`;
  const hasMore =
    briefing.answers.length + briefing.referenceLinks.length + briefing.attachments.length > 0 ||
    Boolean(briefing.itemNotes || briefing.campaignStartDate);
  return (
    <TaskSection
      title="Resumo do pedido"
      action={
        <span className="text-xs text-muted-foreground">
          {can("MEDIA_ADMIN", "VIEW") ? (
            <Link to={`/midia/pedidos/${briefing.requestId}`} className="text-primary underline">
              {number}
            </Link>
          ) : (
            number
          )}{" "}
          · {briefing.requesterName}
        </span>
      }
    >
      <dl className="space-y-3">
        <Fact label="Objetivo">{briefing.objective}</Fact>
        {briefing.audience && <Fact label="Público">{briefing.audience}</Fact>}
        {briefing.mandatoryText && <Fact label="Texto obrigatório">{briefing.mandatoryText}</Fact>}
      </dl>
      {hasMore && (
        <Collapsible open={open} onOpenChange={setOpen}>
          <CollapsibleTrigger asChild>
            <Button type="button" variant="link" size="sm" className="h-8 px-0">
              {open ? "Esconder briefing completo" : "Ver briefing completo"}
              <ChevronDown className={cn("ml-1 h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden="true" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <dl className="space-y-3 pt-1">
              {briefing.answers.map((answer) => (
                <Fact key={answer.label} label={answer.label}>
                  {String(answer.value)}
                </Fact>
              ))}
              {briefing.itemNotes && <Fact label="Observação da peça">{briefing.itemNotes}</Fact>}
              {briefing.campaignStartDate && <Fact label="Início da campanha">{formatDate(briefing.campaignStartDate)}</Fact>}
              {briefing.referenceLinks.length > 0 && (
                <Fact label="Links de referência">
                  <span className="flex flex-col gap-1">
                    {briefing.referenceLinks.map((link) => (
                      <a key={link} href={link} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                        {link}
                      </a>
                    ))}
                  </span>
                </Fact>
              )}
              {briefing.attachments.length > 0 && (
                <Fact label="Anexos">
                  <AssetThumbs assets={briefing.attachments} />
                </Fact>
              )}
            </dl>
          </CollapsibleContent>
        </Collapsible>
      )}
    </TaskSection>
  );
}
