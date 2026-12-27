import { useMutation } from "@tanstack/react-query";
import { FileUp, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { getApiErrorMessage } from "@/lib/api";
import { formatCents, formatDate } from "@/lib/format";
import { AccountSelect, useInvalidateLedger } from "../shared";
import { reconciliationApi, type ImportResult } from "./api";
import { guessMapping, mapCsv, readCsvFile, type CsvMapping } from "./csv-map";

const NONE = "-1";

function ColumnSelect({ label, header, value, onChange }: { label: string; header: string[]; value: number; onChange: (n: number) => void }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      <Select value={String(value)} onValueChange={(v) => onChange(Number(v))}>
        <SelectTrigger aria-label={label}>
          <SelectValue placeholder="Escolha a coluna" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>— nenhuma —</SelectItem>
          {header.map((h, i) => (
            <SelectItem key={i} value={String(i)}>
              {h.trim() || `Coluna ${i + 1}`}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export interface ImportSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accountId: string;
  onImported: (result: ImportResult, accountId: string) => void;
}

/** Importar extrato: OFX vai direto; CSV pede para indicar as colunas de data, descrição e valor. */
export function ImportSheet({ open, onOpenChange, accountId: initialAccount, onImported }: ImportSheetProps) {
  const invalidate = useInvalidateLedger();
  const input = useRef<HTMLInputElement>(null);
  // Só a troca feita nesta janela fica guardada; sem ela, vale a conta aberta na página.
  const [chosenAccount, setChosenAccount] = useState<string | null>(null);
  const accountId = chosenAccount ?? initialAccount;
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<string[][] | null>(null);
  const [map, setMap] = useState<CsvMapping | null>(null);

  const isCsv = !!file && /\.(csv|txt)$/i.test(file.name);
  const header = rows?.[0] ?? [];
  const mapped = rows && map ? mapCsv(rows.slice(1), map) : null;

  function reset() {
    setFile(null);
    setRows(null);
    setMap(null);
    if (input.current) input.current.value = "";
  }

  function close() {
    onOpenChange(false);
    setChosenAccount(null);
    reset();
  }

  async function pick(f: File | undefined) {
    reset();
    if (!f) return;
    if (!/\.(ofx|qfx|csv|txt)$/i.test(f.name)) {
      toast.error("Use um arquivo .ofx ou .csv do extrato.");
      return;
    }
    setFile(f);
    if (/\.(csv|txt)$/i.test(f.name)) {
      const r = await readCsvFile(f);
      if (r.length < 2) {
        toast.error("O arquivo não tem linhas de dados.");
        setFile(null);
        return;
      }
      setRows(r);
      setMap(guessMapping(r[0]));
    }
  }

  const send = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Escolha o arquivo.");
      if (!accountId) throw new Error("Escolha a conta do extrato.");
      if (isCsv) {
        if (!mapped?.lines.length) throw new Error("Nenhuma linha válida: confira as colunas.");
        return reconciliationApi.importCsv({ accountId, fileName: file.name, lines: mapped.lines });
      }
      return reconciliationApi.importOfx(accountId, file);
    },
    onSuccess: async (r) => {
      await invalidate();
      toast.success(
        r.created
          ? `${r.created} linha(s) importada(s)${r.duplicates ? `; ${r.duplicates} já estavam no sistema` : ""}.`
          : "Nenhuma linha nova: o extrato já tinha sido importado.",
      );
      onImported(r, accountId);
      close();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const csvReady = !isCsv || (!!mapped && mapped.lines.length > 0);

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
    >
      <SheetContent className="flex w-full flex-col gap-4 overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Importar extrato</SheetTitle>
          <SheetDescription>OFX (Itaú, Bradesco, BB, Caixa, Santander, Nubank, Inter, Sicoob) ou CSV. Linhas repetidas são ignoradas.</SheetDescription>
        </SheetHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Conta do extrato</Label>
            <AccountSelect value={accountId} onChange={setChosenAccount} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Arquivo</Label>
            <input
              ref={input}
              type="file"
              accept=".ofx,.qfx,.csv,.txt"
              className="sr-only"
              aria-label="Arquivo do extrato"
              onChange={(e) => void pick(e.target.files?.[0])}
            />
            <Button type="button" variant="outline" className="w-full justify-start gap-2" onClick={() => input.current?.click()}>
              <FileUp className="h-4 w-4" aria-hidden="true" />
              <span className="truncate">{file ? file.name : "Escolher .ofx ou .csv"}</span>
            </Button>
          </div>
          {isCsv && map && (
            <div className="space-y-3 rounded-lg border p-3">
              <p className="text-sm font-medium">Colunas do arquivo</p>
              <div className="grid grid-cols-2 gap-3">
                <ColumnSelect label="Data" header={header} value={map.date} onChange={(date) => setMap({ ...map, date })} />
                <ColumnSelect label="Descrição" header={header} value={map.memo} onChange={(memo) => setMap({ ...map, memo })} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Valores</Label>
                <Select value={map.mode} onValueChange={(mode) => setMap({ ...map, mode: mode as CsvMapping["mode"] })}>
                  <SelectTrigger aria-label="Formato dos valores">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="single">Uma coluna (saídas negativas)</SelectItem>
                    <SelectItem value="split">Colunas separadas de crédito e débito</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {map.mode === "single" ? (
                <ColumnSelect label="Valor" header={header} value={map.amount} onChange={(amount) => setMap({ ...map, amount })} />
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <ColumnSelect label="Crédito" header={header} value={map.credit} onChange={(credit) => setMap({ ...map, credit })} />
                  <ColumnSelect label="Débito" header={header} value={map.debit} onChange={(debit) => setMap({ ...map, debit })} />
                </div>
              )}
              {mapped && (
                <div className="space-y-1 text-xs text-muted-foreground">
                  <p>
                    {mapped.lines.length} linha(s) válida(s){mapped.skipped ? `, ${mapped.skipped} descartada(s) (sem data ou valor)` : ""}.
                  </p>
                  {mapped.lines.slice(0, 3).map((l, i) => (
                    <p key={i} className="truncate">
                      {formatDate(l.postedAt)} · {formatCents(l.amountCents)} · {l.memo ?? "—"}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <SheetFooter className="mt-auto gap-2">
          <Button type="button" variant="outline" onClick={close}>
            Cancelar
          </Button>
          <Button type="button" disabled={!file || !accountId || !csvReady || send.isPending} onClick={() => send.mutate()}>
            {send.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Importar
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
