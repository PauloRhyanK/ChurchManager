import { DollarSign } from "lucide-react";
import type { ModuleNav } from "@/components/layout/module-nav";

/** Item de Financeiro no menu lateral. A ordem dos subitens é a do menu. */
export const ledgerNav: ModuleNav = {
  title: "Financeiro",
  url: "/financeiro",
  icon: DollarSign,
  modules: ["FINANCIAL"],
  children: [
    { title: "Visão geral", url: "/financeiro" },
    { title: "Lançamentos", url: "/financeiro/lancamentos" },
    { title: "Dízimos e ofertas", url: "/financeiro/dizimos" },
    { title: "A pagar e a receber", url: "/financeiro/agenda" },
    { title: "Contas e caixas", url: "/financeiro/contas" },
    { title: "Conciliação", url: "/financeiro/conciliacao" },
    { title: "Orçamento", url: "/financeiro/orcamento" },
    { title: "Relatórios", url: "/financeiro/relatorios" },
    { title: "Cotas e campanhas", url: "/financeiro/cotas" },
    { title: "Configurações", url: "/financeiro/configuracoes", modules: ["FINANCIAL_ADMIN"] },
  ],
};
