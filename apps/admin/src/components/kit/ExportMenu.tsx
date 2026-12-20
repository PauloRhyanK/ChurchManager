import { Download, FileSpreadsheet, FileText, Loader2, Printer } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { getApiErrorMessage } from "@/lib/api";
import type { ExportFormat } from "@/lib/export";

export interface ExportMenuProps {
  /** Gera o arquivo. Pode ser assíncrona (buscar tudo na API antes de exportar). */
  onExport: (format: ExportFormat) => unknown | Promise<unknown>;
  /** Com esta função, o menu ganha "Imprimir". */
  onPrint?: () => unknown;
  disabled?: boolean;
  /** Mostra o texto "Exportar" ao lado do ícone (no celular fica só o ícone). */
  showLabel?: boolean;
}

/** Botão de exportar: planilha (XLSX), CSV e, se houver, imprimir. */
export function ExportMenu({ onExport, onPrint, disabled, showLabel = true }: ExportMenuProps) {
  const [busy, setBusy] = useState(false);

  async function run(format: ExportFormat) {
    setBusy(true);
    try {
      await onExport(format);
    } catch (err) {
      toast.error("Não foi possível exportar", { description: getApiErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="gap-2 px-3"
              disabled={disabled || busy}
              aria-label="Exportar"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-4 w-4" aria-hidden="true" />
              )}
              {showLabel && <span className="hidden sm:inline">Exportar</span>}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Exportar ou imprimir</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => void run("xlsx")}>
          <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />
          Planilha (Excel)
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void run("csv")}>
          <FileText className="mr-2 h-4 w-4" aria-hidden="true" />
          CSV
        </DropdownMenuItem>
        {onPrint && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onPrint()}>
              <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
              Imprimir
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
