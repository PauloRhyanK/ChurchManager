import { Radio, TriangleAlert } from "lucide-react";
import type { PonteAction, PonteCatalog } from "../../../api/worship-api";
import { ACTION_META, actionSummary, missingInCatalog } from "../../../lib/actions";
import { formatWhen } from "../../../lib/format";
import { Hint } from "./Hint";
import { TONE_CLASS, iconOf } from "./action-icons";

interface ActionChipsProps {
  actions: PonteAction[] | null;
  catalog: PonteCatalog | null;
  /** Última mudança veio da Ponte: mostra "mudado na Ponte" com a hora. */
  changedOnPonteAt?: string | null;
  changedOnPonte?: boolean;
  /** Há mudança não salva neste momento. */
  dirty?: boolean;
}

/** As ações de um momento em etiquetas pequenas (ícone e nome), para a lista de momentos. */
export function ActionChips({ actions, catalog, changedOnPonte = false, changedOnPonteAt = null, dirty = false }: ActionChipsProps) {
  if (!actions && !changedOnPonte && !dirty) return null;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {actions?.length === 0 && <span className="text-[11px] text-muted-foreground">sem ações</span>}
      {actions?.map((a, i) => {
        const meta = ACTION_META[a.tipo];
        if (!meta) return null;
        const Icon = iconOf(a);
        const gone = missingInCatalog(a, catalog);
        const text = actionSummary(a, catalog);
        return (
          <Hint key={i} label={gone ? `${meta.label}: “${gone}” não existe mais na igreja` : `${meta.label}: ${text}`}>
            <span
              className={`inline-flex max-w-[11rem] items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
                gone ? "bg-destructive/10 text-destructive ring-1 ring-inset ring-destructive/40" : TONE_CLASS[meta.tone]
              }`}
            >
              {gone ? <TriangleAlert className="h-3 w-3 flex-none" aria-hidden="true" /> : <Icon className="h-3 w-3 flex-none" aria-hidden="true" />}
              <span className="truncate">{text}</span>
              {gone && <span className="sr-only"> (não existe mais na igreja)</span>}
            </span>
          </Hint>
        );
      })}
      {changedOnPonte && (
        <Hint label={`Mudado na Ponte${changedOnPonteAt ? ` ${formatWhen(changedOnPonteAt)}` : ""}`}>
          <span className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            <Radio className="h-3 w-3" aria-hidden="true" />
            mudado na Ponte
          </span>
        </Hint>
      )}
      {dirty && (
        <Hint label="Mudança ainda não salva">
          <span className="inline-flex h-2 w-2 rounded-full bg-amber-500" role="img" aria-label="Mudança ainda não salva" />
        </Hint>
      )}
    </span>
  );
}
