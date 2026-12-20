import { Trash2, TriangleAlert } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { PonteAction, PonteCatalog } from "../../../api/worship-api";
import { ACTION_META, ACTION_TYPES, MAX_ACTIONS, actionError, missingInCatalog, newAction } from "../../../lib/actions";
import { SortableList } from "../SortableList";
import { ActionFields } from "./ActionFields";
import { Hint } from "./Hint";
import { ACTION_ICON, TONE_CLASS, iconOf } from "./action-icons";

interface ActionsEditorProps {
  /** null: momento não montado; a lista vazia é "montado para não fazer nada". */
  actions: PonteAction[] | null;
  catalog: PonteCatalog | null;
  /** Só leitura (sem permissão) ou travado enquanto salva. */
  disabled?: boolean;
  /** Esconde a fileira de tipos (só leitura). */
  readOnly?: boolean;
  onChange: (next: PonteAction[] | null) => void;
  /** O que mostrar quando não há ação. */
  empty?: ReactNode;
}

const newKey = () => globalThis.crypto.randomUUID();

/**
 * As ações de um momento: fileira de tipos (ícone com dica), um cartão por
 * ação com as opções do catálogo, arrastar para reordenar e tirar.
 */
export function ActionsEditor({ actions, catalog, disabled = false, readOnly = false, onChange, empty }: ActionsEditorProps) {
  const list = actions ?? [];
  // Chave estável de cada cartão (para arrastar); acompanha as mudanças feitas aqui.
  const keysRef = useRef<string[]>([]);
  if (keysRef.current.length !== list.length) keysRef.current = list.map((_, i) => keysRef.current[i] ?? newKey());
  const keys = keysRef.current;
  const commit = (next: PonteAction[], nextKeys: string[]) => {
    keysRef.current = nextKeys;
    onChange(next);
  };
  const full = list.length >= MAX_ACTIONS;

  return (
    <div className="flex flex-col gap-3">
      {!readOnly && (
        <div role="toolbar" aria-label="Acrescentar ação" className="flex flex-wrap gap-1">
          {ACTION_TYPES.map((tipo) => {
            const meta = ACTION_META[tipo];
            const Icon = ACTION_ICON[tipo];
            const noCatalog = meta.needsCatalog && !catalog;
            const blocked = disabled || full || noCatalog;
            const hint = full
              ? `No máximo ${MAX_ACTIONS} ações por momento.`
              : noCatalog
                ? `${meta.label}: abra a Ponte no PC da igreja para trazer as opções.`
                : `${meta.label} · ${meta.hint}`;
            return (
              <Hint key={tipo} label={hint}>
                <button
                  type="button"
                  aria-label={`Acrescentar ${meta.label}`}
                  aria-disabled={blocked}
                  onClick={() => {
                    if (blocked) return;
                    commit([...list, newAction(tipo, catalog)], [...keys, newKey()]);
                  }}
                  className={cn(
                    "inline-flex h-9 w-9 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    blocked ? "cursor-not-allowed opacity-40" : "hover:bg-accent",
                    !blocked && meta.tone === "amber" && "text-amber-700 dark:text-amber-300",
                    !blocked && meta.tone === "blue" && "text-sky-700 dark:text-sky-300",
                  )}
                >
                  <Icon className="h-4 w-4" />
                </button>
              </Hint>
            );
          })}
        </div>
      )}

      {list.length === 0 ? (
        empty
      ) : (
        <SortableList
          variant="cards"
          items={list.map((action, i) => ({ key: keys[i], action }))}
          disabled={disabled || readOnly}
          labelOf={(item) => ACTION_META[item.action.tipo]?.label ?? item.action.tipo}
          onReorder={(next) =>
            commit(
              next.map((n) => n.action),
              next.map((n) => n.key),
            )
          }
          renderItem={({ action }, index) => {
            const meta = ACTION_META[action.tipo];
            if (!meta) return <span className="text-sm text-muted-foreground">Ação desconhecida: {String(action.tipo)}</span>;
            const Icon = iconOf(action);
            const gone = missingInCatalog(action, catalog);
            const error = actionError(action);
            return (
              <>
                <span className={cn("mt-0.5 flex h-8 w-8 flex-none items-center justify-center rounded-lg", TONE_CLASS[meta.tone])} aria-hidden="true">
                  <Icon className="h-4 w-4" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-sm font-semibold">{meta.label}</span>
                    {gone && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive">
                        <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />“{gone}” não existe mais na igreja
                      </span>
                    )}
                  </div>
                  <ActionFields
                    action={action}
                    catalog={catalog}
                    disabled={disabled || readOnly}
                    onChange={(next) =>
                      commit(
                        list.map((a, i) => (i === index ? next : a)),
                        keys,
                      )
                    }
                  />
                  {error && !readOnly && <p className="text-xs text-destructive">{error}</p>}
                </div>
                {!readOnly && (
                  <Hint label="Tirar esta ação">
                    <button
                      type="button"
                      aria-label={`Tirar a ação ${meta.label}`}
                      disabled={disabled}
                      onClick={() =>
                        commit(
                          list.filter((_, i) => i !== index),
                          keys.filter((_, i) => i !== index),
                        )
                      }
                      className="inline-flex h-8 w-8 flex-none items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-destructive disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </Hint>
                )}
              </>
            );
          }}
        />
      )}
    </div>
  );
}
