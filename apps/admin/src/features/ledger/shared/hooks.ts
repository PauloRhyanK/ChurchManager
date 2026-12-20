import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { ledgerApi } from "./api";

export const LEDGER_KEY = ["ledger"] as const;

/** Contas, categorias, centros de custo e formas de pagamento ativos, num só pedido. */
export function useLedgerLookups() {
  return useQuery({ queryKey: [...LEDGER_KEY, "lookups"], queryFn: ledgerApi.lookups, staleTime: 60_000 });
}

/** Invalida tudo do livro-caixa (listas, contas, extratos, seletores). Chame depois de gravar. */
export function useInvalidateLedger() {
  const qc = useQueryClient();
  return useCallback(() => qc.invalidateQueries({ queryKey: LEDGER_KEY }), [qc]);
}
