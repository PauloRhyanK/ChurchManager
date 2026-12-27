import { BookOpen, CalendarDays, Church, LayoutDashboard, Music } from "lucide-react";
import { cellsNav } from "@/features/cells/nav";
import { ledgerNav } from "@/features/ledger/nav";
import { mediaNav } from "@/features/media/nav";
import { membersNav } from "@/features/members/nav";
import { schedulesNav } from "@/features/schedules/nav";
import type { ModuleNav } from "./module-nav";

/**
 * Menu principal, na ordem em que aparece. Os módulos novos trazem o item pronto do
 * próprio `features/<modulo>/nav.ts`: mude lá, não aqui.
 */
export const MAIN_NAV: ModuleNav[] = [
  { title: "Visão Geral", url: "/", icon: LayoutDashboard, modules: ["DASHBOARD"] },
  membersNav,
  ledgerNav,
  { title: "Eventos", url: "/eventos", icon: CalendarDays, modules: ["EVENTS"] },
  {
    title: "Cultos",
    url: "/cultos",
    icon: Music,
    modules: ["WORSHIP"],
    children: [
      { title: "Calendário", url: "/cultos/roteiro" },
      { title: "Músicas", url: "/cultos/musicas" },
    ],
  },
  { title: "Palavras", url: "/palavras", icon: BookOpen, modules: ["SERMONS"] },
  schedulesNav,
  cellsNav,
  mediaNav,
  // Igreja inclui a aba Site.
  { title: "Igreja", url: "/igreja", icon: Church, modules: ["CHURCH", "SITE"] },
];

/** Caminho completo → rótulo, para a trilha do cabeçalho (o módulo vence o próprio índice). */
export const NAV_LABELS: Record<string, string> = Object.fromEntries([
  ...MAIN_NAV.flatMap((item) => (item.children ?? []).map((child) => [child.url, child.title] as const)),
  ...MAIN_NAV.map((item) => [item.url, item.title] as const),
]);
