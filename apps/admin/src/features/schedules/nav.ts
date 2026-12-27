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
    { title: "Saúde da escala", url: "/escalas/saude" },
    { title: "Trocas", url: "/escalas/trocas" },
    { title: "Check-in", url: "/escalas/checkin" },
    { title: "Voluntários", url: "/escalas/voluntarios" },
    { title: "Times", url: "/escalas/times" },
    { title: "Ministérios e funções", url: "/escalas/ministerios" },
    { title: "Relatórios", url: "/escalas/relatorios" },
    { title: "Configurações", url: "/escalas/configuracoes" },
  ],
};
