import { Network } from "lucide-react";
import { ComingSoonPage } from "@/components/kit";

/** Marcador: o fluxo do módulo troca pela tela real. */
export default function SupervisionPage() {
  return (
    <ComingSoonPage title="Supervisão" icon={Network} description="Indicadores, organograma e relatórios atrasados." />
  );
}
