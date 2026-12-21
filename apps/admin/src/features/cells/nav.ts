import { House } from "lucide-react";
import type { ModuleNav } from "@/components/layout/module-nav";

/** Item de Células no menu lateral. A ordem dos subitens é a do menu. */
export const cellsNav: ModuleNav = {
  title: "Células",
  url: "/celulas",
  icon: House,
  modules: ["CELLS"],
  children: [
    { title: "Células", url: "/celulas" },
    { title: "Minha célula", url: "/celulas/minha" },
    { title: "Calendário", url: "/celulas/calendario" },
    { title: "Supervisão", url: "/celulas/supervisao" },
    { title: "Consolidação", url: "/celulas/consolidacao" },
    { title: "Relatórios", url: "/celulas/relatorios" },
    { title: "Configurações", url: "/celulas/configuracoes" },
  ],
};
