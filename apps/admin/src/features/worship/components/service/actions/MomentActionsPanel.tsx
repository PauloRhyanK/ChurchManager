import { Import, Radio, RotateCcw, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { PonteAction, PonteCatalogState } from "../../../api/worship-api";
import { sanitizeActions } from "../../../lib/actions";
import { formatWhen } from "../../../lib/format";
import { ActionsEditor } from "./ActionsEditor";
import { Hint } from "./Hint";

interface MomentActionsPanelProps {
  name: string;
  actions: PonteAction[] | null;
  /** undefined enquanto carrega. */
  catalog: PonteCatalogState | undefined;
  canEdit: boolean;
  /** Trava enquanto salva. */
  busy?: boolean;
  onChange: (next: PonteAction[] | null) => void;
  /** A última mudança veio da Ponte. */
  changedOnPonte?: boolean;
  changedOnPonteAt?: string | null;
  /** Aviso acima das ações (ex.: mudou enquanto você editava). */
  notice?: ReactNode;
  /** Na tela estreita, o editor fecha. */
  onClose?: () => void;
  className?: string;
}

/** O momento escolhido: o que acontece ao tocar nele na Ponte. */
export function MomentActionsPanel({
  name,
  actions,
  catalog,
  canEdit,
  busy = false,
  onChange,
  changedOnPonte = false,
  changedOnPonteAt = null,
  notice,
  onClose,
  className,
}: MomentActionsPanelProps) {
  const cat = catalog?.catalog ?? null;
  const fromPonte = cat?.momentos ?? [];
  const disabled = !canEdit || busy;

  return (
    <section aria-label={`Ações de ${name}`} className={cn("flex flex-col gap-3 rounded-xl border bg-card p-4", className)}>
      <header className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="truncate text-base font-semibold">{name}</h3>
          <p className="text-xs text-muted-foreground">O que acontece ao tocar neste momento</p>
          {changedOnPonte && (
            <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              Mudado na Ponte{changedOnPonteAt ? ` ${formatWhen(changedOnPonteAt)}` : ""}
            </p>
          )}
        </div>
        {canEdit && (
          <DropdownMenu>
            <Hint label={cat ? "Trazer as ações de um momento da Ponte" : "A Ponte ainda não enviou os momentos dela"}>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="sm" className="gap-1.5 px-2" disabled={disabled || !fromPonte.length}>
                  <Import className="h-4 w-4" aria-hidden="true" />
                  Trazer da Ponte
                </Button>
              </DropdownMenuTrigger>
            </Hint>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel className="text-xs text-muted-foreground">Momentos da Ponte</DropdownMenuLabel>
              {fromPonte.map((m) => (
                <DropdownMenuItem key={m.id} onSelect={() => onChange(sanitizeActions(m.acoes))}>
                  <span className="flex-1">{m.nome}</span>
                  <span className="text-xs text-muted-foreground">{m.acoes.length}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {canEdit && actions !== null && (
          <Hint label="Voltar ao padrão da Ponte (desmonta este momento)">
            <Button type="button" variant="ghost" size="icon" className="h-9 w-9" aria-label="Voltar ao padrão da Ponte" disabled={disabled} onClick={() => onChange(null)}>
              <RotateCcw className="h-4 w-4" />
            </Button>
          </Hint>
        )}
        {onClose && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-9 w-9"
            aria-label="Fechar as ações"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </header>

      {notice}

      <ActionsEditor
        actions={actions}
        catalog={cat}
        disabled={disabled}
        readOnly={!canEdit}
        onChange={onChange}
        empty={
          <p className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
            {actions === null ? "Não montado: a Ponte faz o que já faz neste momento." : "Montado para não fazer nada."}
          </p>
        }
      />

      {catalog && (
        <p className="text-[11px] text-muted-foreground">
          {cat
            ? `Opções enviadas pela Ponte ${formatWhen(catalog.updatedAt) || "sem data"}`
            : "A Ponte ainda não enviou as opções. Abra a Ponte no PC da igreja."}
        </p>
      )}
    </section>
  );
}
