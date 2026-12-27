import type { LucideIcon } from "lucide-react";
import type { ComponentType } from "react";
import type { PermissionLevel, PermissionModule } from "@/lib/auth-storage";

/** Subitem do menu de um módulo. */
export interface ModuleNavChild {
  title: string;
  /** Caminho completo (ex.: "/financeiro/lancamentos"). */
  url: string;
  /** Some sem esta permissão (além da do módulo). */
  modules?: PermissionModule[];
  /** Nível exigido em `modules`. Padrão: VIEW. */
  level?: PermissionLevel;
  /** Número ao lado do título (ex.: pendências). Só é montado com o submenu aberto. */
  badge?: ComponentType;
}

/** Item de menu de um módulo: cada feature exporta o seu no `nav.ts`. */
export interface ModuleNav {
  title: string;
  /** Raiz do módulo (ex.: "/financeiro"). */
  url: string;
  icon: LucideIcon;
  /** Aparece com VIEW em qualquer um destes. */
  modules: PermissionModule[];
  /** O item leva ao primeiro subitem visível. */
  children?: ModuleNavChild[];
}

/** O subitem que corresponde ao caminho: o de URL mais longa que casa (o índice só vale sozinho). */
export function activeChildUrl(children: ModuleNavChild[], pathname: string): string | undefined {
  let best: string | undefined;
  for (const child of children) {
    const matches = pathname === child.url || pathname.startsWith(`${child.url}/`);
    if (matches && (!best || child.url.length > best.length)) best = child.url;
  }
  return best;
}
