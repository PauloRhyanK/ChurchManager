import { Printer, X } from "lucide-react";
import { createPortal } from "react-dom";
import { IconButton } from "@/components/kit";

/**
 * Tela cheia para impressão (termo, informe). Na impressão só o conteúdo sai; no navegador
 * "Salvar como PDF" gera o arquivo. Cada filho direto de `.print-pages` é uma página.
 */
export function PrintOverlay({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return createPortal(
    <div id="print-root" className="fixed inset-0 z-[100] overflow-auto bg-muted/60 print:static print:overflow-visible print:bg-white">
      <style>{`@media print{body>*:not(#print-root){display:none!important}.print-pages>*{break-after:page}.print-pages>*:last-child{break-after:auto}@page{margin:14mm}}`}</style>
      <div className="sticky top-0 z-10 flex justify-end gap-1 border-b bg-background p-2 print:hidden">
        <IconButton icon={Printer} label="Imprimir ou salvar em PDF" onClick={() => window.print()} />
        <IconButton icon={X} label="Fechar" variant="outline" onClick={onClose} />
      </div>
      <div className="print-pages mx-auto max-w-[800px] space-y-4 p-3 print:max-w-none print:space-y-0 print:p-0">{children}</div>
    </div>,
    document.body,
  );
}
