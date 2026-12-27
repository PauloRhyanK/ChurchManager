import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import type { BriefingConfig } from "../../types";
import type { BriefingValues } from "../briefing-schema";

/** O que cada passo do formulário recebe: valores, gravador por caminho (`items.0.quantity`) e erros por caminho. */
export interface StepProps {
  config: BriefingConfig;
  values: BriefingValues;
  set: (path: string, value: unknown) => void;
  errors: Record<string, string>;
}

/** Mesmo visual do `Input` do kit, para o `<select>` nativo (no celular abre a lista do sistema). */
export const SELECT_CLASS =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

export function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
