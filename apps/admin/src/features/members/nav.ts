import { Users } from "lucide-react";
import type { ModuleNav } from "@/components/layout/module-nav";
import { PendingCount } from "./site-requests/PendingCount";

/** Item de Pessoas no menu lateral. A ordem dos subitens é a do menu. */
export const membersNav: ModuleNav = {
  title: "Pessoas",
  url: "/pessoas",
  icon: Users,
  modules: ["MEMBERS"],
  children: [
    { title: "Membros", url: "/pessoas" },
    { title: "Visitantes", url: "/pessoas/visitantes" },
    { title: "Aniversariantes", url: "/pessoas/aniversariantes" },
    { title: "Importar", url: "/pessoas/importar" },
    { title: "Duplicados", url: "/pessoas/duplicados" },
    { title: "Pedidos do site", url: "/pessoas/pedidos-do-site", modules: ["MEMBERS"], level: "EDIT", badge: PendingCount },
    { title: "Relatórios", url: "/pessoas/relatorios" },
    { title: "Reconhecimento", url: "/pessoas/reconhecimento-teste", modules: ["MEMBERS"], level: "EDIT" },
    { title: "Presença por rosto", url: "/pessoas/presenca-rosto", modules: ["MEMBERS", "CHECKIN"], level: "EDIT" },
    { title: "Configurações", url: "/pessoas/configuracoes" },
  ],
};
