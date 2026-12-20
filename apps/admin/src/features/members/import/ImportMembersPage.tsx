import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, FileUp, Loader2, Pencil, SkipForward, Upload, UserPlus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState, IconButton, PageShell, StatGrid, StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getApiErrorMessage } from "@/lib/api";
import { downloadCsv, downloadXlsx } from "@/lib/export";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { importApi, type ImportField, type ImportJob, type ImportMode, type RowResult } from "./import-api";
import { norm, readSpreadsheet } from "./sheet";

const BATCH = 200;
const ACTION_LABEL = { create: "Criar", update: "Atualizar", skip: "Pular", error: "Erro" } as const;
const ACTION_TONE = { create: "success", update: "info", skip: "neutral", error: "danger" } as const;

type Step = "file" | "map" | "preview" | "done";

/** `/pessoas/importar`: planilha → mapeamento → prévia → importação em lotes. */
export default function ImportMembersPage() {
  const fieldsQ = useQuery({ queryKey: ["members", "import", "fields"], queryFn: importApi.fields });
  const jobsQ = useQuery({ queryKey: ["members", "import", "jobs"], queryFn: importApi.jobs });
  const fileInput = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>("file");
  const [fileName, setFileName] = useState("");
  const [matrix, setMatrix] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<number, string>>({});
  const [mode, setMode] = useState<ImportMode>("CREATE_UPDATE");
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [results, setResults] = useState<RowResult[]>([]);
  const [job, setJob] = useState<ImportJob | null>(null);

  const allFields: ImportField[] = useMemo(
    () => [...(fieldsQ.data?.fields ?? []), ...(fieldsQ.data?.customFields ?? [])],
    [fieldsQ.data],
  );
  const header = matrix[0] ?? [];
  const dataRows = useMemo(() => matrix.slice(1), [matrix]);

  const buildRows = () =>
    dataRows.map((cells) => {
      const o: Record<string, string> = {};
      for (const [col, key] of Object.entries(mapping)) {
        const v = (cells[Number(col)] ?? "").trim();
        if (key && v) o[key] = v;
      }
      return o;
    });

  async function pickFile(file: File | undefined) {
    if (!file) return;
    setBusy("Lendo a planilha…");
    try {
      const m = await readSpreadsheet(file);
      if (m.length < 2) throw new Error("A planilha precisa de um cabeçalho e ao menos uma linha.");
      if (m.length - 1 > 5000) throw new Error("Máximo de 5.000 linhas por arquivo. Divida a planilha.");
      const auto: Record<number, string> = {};
      const used = new Set<string>();
      m[0].forEach((h, i) => {
        const exact = allFields.find(
          (f) => !used.has(f.key) && (norm(f.label) === norm(h) || norm(f.key) === norm(h) || norm(f.key.replace("custom.", "")) === norm(h)),
        );
        const partial = norm(h).length >= 4 ? allFields.find((f) => !used.has(f.key) && norm(f.label).includes(norm(h))) : undefined;
        const hit = exact ?? partial;
        if (hit) {
          auto[i] = hit.key;
          used.add(hit.key);
        }
      });
      setMatrix(m);
      setMapping(auto);
      setFileName(file.name);
      setStep("map");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível ler o arquivo.");
    } finally {
      setBusy(null);
    }
  }

  async function runPreview() {
    const keys = Object.values(mapping).filter(Boolean);
    if (!keys.includes("fullName") && !keys.includes("cpf")) {
      toast.error("Ligue ao menos a coluna do nome ou a do CPF.");
      return;
    }
    setBusy("Conferindo as linhas…");
    setProgress(0);
    try {
      const rows = buildRows();
      const out: RowResult[] = [];
      for (let i = 0; i < rows.length; i += BATCH) {
        const r = await importApi.preview({ mode, startRow: i + 2, rows: rows.slice(i, i + BATCH) });
        out.push(...r.results);
        setProgress(Math.round(((i + BATCH) / rows.length) * 100));
      }
      setResults(out);
      setStep("preview");
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function runImport() {
    setBusy("Importando…");
    setProgress(0);
    try {
      const rows = buildRows();
      const started = await importApi.start({ fileName, totalRows: rows.length });
      for (let i = 0; i < rows.length; i += BATCH) {
        await importApi.batch(started.id, { mode, startRow: i + 2, rows: rows.slice(i, i + BATCH) });
        setProgress(Math.round(((i + BATCH) / rows.length) * 100));
      }
      const done = await importApi.finish(started.id);
      setJob(await importApi.job(done.id));
      void jobsQ.refetch();
      setStep("done");
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  function reset() {
    setStep("file");
    setMatrix([]);
    setMapping({});
    setResults([]);
    setJob(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  async function downloadTemplate(format: "csv" | "xlsx") {
    const fields = allFields;
    const rows = [fields.map((f) => f.label), fields.map((f) => f.example)];
    if (format === "csv") downloadCsv("modelo-importacao-pessoas", rows);
    else await downloadXlsx("modelo-importacao-pessoas", rows, { sheetName: "Pessoas" });
  }

  const counts = useMemo(() => {
    const c = { create: 0, update: 0, skip: 0, error: 0 };
    for (const r of results) c[r.action]++;
    return c;
  }, [results]);

  function downloadErrors(j: ImportJob) {
    downloadCsv("erros-importacao", [
      ["Linha", "Nome", "Problema"],
      ...(j.errors ?? []).map((e) => [e.row, e.name, e.message]),
    ]);
  }

  return (
    <PageShell
      title="Importar planilha"
      description="Cadastre muita gente de uma vez. Quem tem CPF já cadastrado é atualizado."
      icon={Upload}
      back={{ to: "/pessoas", label: "Pessoas" }}
      actions={
        <span className="inline-flex gap-1">
          <IconButton icon={FileSpreadsheet} label="Baixar modelo (XLSX)" onClick={() => void downloadTemplate("xlsx")} disabled={!allFields.length} />
          <IconButton icon={Download} label="Baixar modelo (CSV)" onClick={() => void downloadTemplate("csv")} disabled={!allFields.length} />
        </span>
      }
    >
      {busy && (
        <Card>
          <CardContent className="space-y-2 pt-6">
            <p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {busy}</p>
            <Progress value={Math.min(100, progress)} />
          </CardContent>
        </Card>
      )}

      {step === "file" && (
        <Card>
          <CardContent className="pt-6">
            <input ref={fileInput} type="file" accept=".xlsx,.csv,.txt" className="hidden" onChange={(e) => void pickFile(e.target.files?.[0])} />
            <EmptyState
              icon={FileUp}
              title="Escolha a planilha"
              description="Arquivo .xlsx ou .csv, com o nome das colunas na primeira linha. Baixe o modelo pelos ícones acima."
              action={<Button onClick={() => fileInput.current?.click()} disabled={!!busy || fieldsQ.isLoading}>Escolher arquivo</Button>}
            />
          </CardContent>
        </Card>
      )}

      {step === "map" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Ligue as colunas aos campos da ficha</CardTitle>
            <p className="text-sm text-muted-foreground">{fileName} · {dataRows.length} linhas</p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              {header.map((h, i) => (
                <div key={i} className="grid items-center gap-2 sm:grid-cols-[1fr_1fr]">
                  <div className="min-w-0 text-sm">
                    <span className="font-medium">{h || `Coluna ${i + 1}`}</span>
                    <span className="block truncate text-xs text-muted-foreground">ex.: {dataRows[0]?.[i] || "—"}</span>
                  </div>
                  <select
                    aria-label={`Campo para a coluna ${h}`}
                    className="h-9 rounded-md border bg-background px-2 text-sm"
                    value={mapping[i] ?? ""}
                    onChange={(e) => setMapping((m) => ({ ...m, [i]: e.target.value }))}
                  >
                    <option value="">Ignorar esta coluna</option>
                    {allFields.map((f) => (
                      <option key={f.key} value={f.key} disabled={Object.entries(mapping).some(([c, k]) => k === f.key && Number(c) !== i)}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(["CREATE_UPDATE", "CREATE_ONLY"] as ImportMode[]).map((m) => (
                <Button key={m} size="sm" variant={mode === m ? "default" : "outline"} onClick={() => setMode(m)}>
                  {m === "CREATE_UPDATE" ? "Criar e atualizar" : "Só criar"}
                </Button>
              ))}
              <span className="text-xs text-muted-foreground">
                {mode === "CREATE_UPDATE" ? "CPF já cadastrado: atualiza só os campos preenchidos." : "CPF já cadastrado: a linha é pulada."}
              </span>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={reset}>Voltar</Button>
              <Button onClick={() => void runPreview()} disabled={!!busy}>Conferir linhas</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {step === "preview" && (
        <>
          <StatGrid
            items={[
              { title: "Criar", value: String(counts.create), icon: UserPlus },
              { title: "Atualizar", value: String(counts.update), icon: Pencil },
              { title: "Pular", value: String(counts.skip), icon: SkipForward },
              { title: "Com erro", value: String(counts.error), icon: AlertTriangle },
            ]}
          />
          <Card>
            <CardHeader><CardTitle className="text-base">Prévia por linha</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="max-h-96 overflow-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-16">Linha</TableHead>
                      <TableHead>Nome</TableHead>
                      <TableHead>Ação</TableHead>
                      <TableHead>Observação</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {[...results].sort((a, b) => Number(b.action === "error") - Number(a.action === "error")).slice(0, 300).map((r) => (
                      <TableRow key={r.row} className={cn(r.action === "error" && "bg-destructive/5")}>
                        <TableCell>{r.row}</TableCell>
                        <TableCell className="max-w-[12rem] truncate">{r.name}</TableCell>
                        <TableCell><StatusBadge label={ACTION_LABEL[r.action]} tone={ACTION_TONE[r.action]} /></TableCell>
                        <TableCell className="text-xs text-muted-foreground">{r.message}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {results.length > 300 && <p className="text-xs text-muted-foreground">Mostrando 300 de {results.length} linhas (erros primeiro).</p>}
              <p className="text-sm text-muted-foreground">Linhas com erro não são gravadas; o resto é importado normalmente.</p>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setStep("map")}>Voltar</Button>
                <Button onClick={() => void runImport()} disabled={!!busy || counts.create + counts.update === 0}>
                  Importar {counts.create + counts.update} linhas
                </Button>
              </div>
            </CardContent>
          </Card>
        </>
      )}

      {step === "done" && job && (
        <Card>
          <CardContent className="space-y-4 pt-6">
            <p className="flex items-center gap-2 font-medium"><CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" /> Importação concluída</p>
            <StatGrid
              items={[
                { title: "Criadas", value: String(job.createdRows), icon: UserPlus },
                { title: "Atualizadas", value: String(job.updatedRows), icon: Pencil },
                { title: "Puladas ou com erro", value: String(job.skippedRows), icon: AlertTriangle },
              ]}
            />
            <div className="flex flex-wrap gap-2">
              {!!job.errors?.length && (
                <Button variant="outline" className="gap-2" onClick={() => downloadErrors(job)}>
                  <Download className="h-4 w-4" aria-hidden="true" /> Baixar erros ({job.errors.length})
                </Button>
              )}
              <Button onClick={reset}>Nova importação</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {!!jobsQ.data?.items.length && (
        <Card>
          <CardHeader><CardTitle className="text-base">Importações anteriores</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {jobsQ.data.items.map((j) => (
              <div key={j.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 text-sm last:border-0">
                <div className="min-w-0">
                  <p className="truncate font-medium">{j.fileName}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDate(j.createdAt, "datetime")} · {j.createdByName ?? "—"} · {j.createdRows} criadas, {j.updatedRows} atualizadas, {j.skippedRows} puladas
                  </p>
                </div>
                {j.skippedRows > 0 && (
                  <IconButton
                    icon={Download}
                    label="Baixar erros"
                    onClick={() => void importApi.job(j.id).then(downloadErrors).catch((e) => toast.error(getApiErrorMessage(e)))}
                  />
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </PageShell>
  );
}
