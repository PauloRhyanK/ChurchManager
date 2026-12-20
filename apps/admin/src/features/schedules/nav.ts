import { CalendarCheck } from "lucide-react";
import type { ModuleNav } from "@/components/layout/module-nav";

/** Item de Escalas no menu lateral. A ordem dos subitens é a do menu. */
export const schedulesNav: ModuleNav = {
  title: "Escalas",
  url: "/escalas",
  icon: CalendarCheck,
  modules: ["SCHEDULES"],
  children: [
    { title: "Escalas", url: "/escalas" },
    { title: "Minhas escalas", url: "/escalas/minhas" },
    { title: "Voluntários", url: "/escalas/voluntarios" },
    { title: "Ministérios e funções", url: "/escalas/ministerios" },
    { title: "Relatórios", url: "/escalas/relatorios" },
    { title: "Configurações", url: "/escalas/configuracoes" },
  ],
};
