import { Clapperboard } from "lucide-react";
import type { ModuleNav } from "@/components/layout/module-nav";

/** Item de Mídia no menu lateral. A ordem dos subitens é a do menu. */
export const mediaNav: ModuleNav = {
  title: "Mídia",
  url: "/midia",
  icon: Clapperboard,
  modules: ["MEDIA", "MEDIA_ADMIN", "MEDIA_PHOTOS"],
  children: [
    { title: "Visão geral", url: "/midia" },
    { title: "Pedidos", url: "/midia/pedidos", modules: ["MEDIA_ADMIN"] },
    { title: "Demandas", url: "/midia/demandas" },
    { title: "Acervo", url: "/midia/acervo" },
    { title: "Fotos do culto", url: "/midia/fotos", modules: ["MEDIA_PHOTOS", "MEDIA_ADMIN"] },
    { title: "Configurações", url: "/midia/configuracoes", modules: ["MEDIA_ADMIN"] },
  ],
};
