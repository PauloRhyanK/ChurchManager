import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export interface EntityTab {
  /** Valor na URL (`?aba=familia`). */
  value: string;
  label: string;
  icon?: LucideIcon;
  /** Só é montado quando a aba está aberta. */
  content: ReactNode;
  /** Ex.: contador ao lado do rótulo. */
  badge?: ReactNode;
  /** Esconde a aba (ex.: sem permissão). */
  hidden?: boolean;
}

export interface EntityTabsProps {
  tabs: EntityTab[];
  /** Controlado: sem ele, a aba vive na URL. */
  value?: string;
  onValueChange?: (value: string) => void;
  /** Nome do parâmetro na URL. Padrão: "aba". Use `false` para não mexer na URL. */
  urlParam?: string | false;
  /** Cabeçalho da ficha acima das abas (foto, nome, situação). */
  header?: ReactNode;
  className?: string;
}

/**
 * Ficha em abas (Dados, Família, Contribuições...). A aba aberta fica na URL para o link
 * levar direto a ela. No celular a fileira de abas rola para o lado.
 */
export function EntityTabs({ tabs, value, onValueChange, urlParam = "aba", header, className }: EntityTabsProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const visible = tabs.filter((t) => !t.hidden);
  const fromUrl = urlParam ? searchParams.get(urlParam) : null;
  const requested = value ?? fromUrl ?? undefined;
  const active = visible.some((t) => t.value === requested) ? (requested as string) : visible[0]?.value;

  function change(next: string) {
    onValueChange?.(next);
    if (value === undefined && urlParam) {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          if (next === visible[0]?.value) params.delete(urlParam);
          else params.set(urlParam, next);
          return params;
        },
        { replace: true },
      );
    }
  }

  if (!active) return null;

  return (
    <div className={cn("space-y-4", className)}>
      {header}
      <Tabs value={active} onValueChange={change}>
        <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
          <TabsList className="h-auto w-max justify-start gap-1 rounded-xl p-1">
            {visible.map(({ value: tabValue, label, icon: Icon, badge }) => (
              <TabsTrigger key={tabValue} value={tabValue} className="gap-2 rounded-lg px-3 py-2">
                {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
                {label}
                {badge}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {visible.map((tab) => (
          <TabsContent key={tab.value} value={tab.value} className="mt-4">
            {tab.content}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
