import { useMutation } from "@tanstack/react-query";
import { Loader2, ScanSearch, ShieldAlert } from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { EmptyState, PageShell } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { errorText } from "../shared/helpers";
import { faceApi } from "./face-api";
import { FaceStage } from "./FaceStage";
import type { FaceAnalysis } from "./human";

/** `/pessoas/reconhecimento-teste`: abre a câmera e mostra quem a API reconhece. Nada é gravado. */
export default function FaceTestPage() {
  const canEdit = usePermissions().can("MEMBERS", "EDIT");
  const last = useRef<FaceAnalysis | null>(null);
  const [ready, setReady] = useState(false);
  const [threshold, setThreshold] = useState("");

  const identify = useMutation({
    mutationFn: (embedding: number[]) => {
      const t = threshold.trim() === "" ? undefined : Number(threshold.replace(",", "."));
      return faceApi.identify(embedding, t !== undefined && Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : undefined);
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const run = () => {
    const a = last.current;
    if (!a?.embedding) return toast.error("Nenhum rosto pronto: olhe para a câmera.");
    identify.mutate(a.embedding);
  };
  const r = identify.data;

  return (
    <PageShell
      title="Teste de reconhecimento"
      description="Confira quem a câmera reconhece. Nada é gravado."
      icon={ScanSearch}
      back={{ to: "/pessoas", label: "Membros" }}
    >
      {!canEdit ? (
        <EmptyState icon={ShieldAlert} title="Sem permissão" description="É preciso poder editar Pessoas para usar o teste." />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-3">
            <FaceStage
              onFrame={(a) => {
                last.current = a;
                setReady(a.problem === "ok");
              }}
            />
            <div className="flex flex-wrap items-end gap-3">
              <Button onClick={run} disabled={!ready || identify.isPending} className="gap-2">
                {identify.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ScanSearch className="h-4 w-4" aria-hidden="true" />}
                Identificar
              </Button>
              <div className="space-y-1">
                <Label htmlFor="face-threshold" className="text-xs">
                  Limiar (0 a 1)
                </Label>
                <Input id="face-threshold" className="w-24" inputMode="decimal" placeholder="padrão" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
              </div>
            </div>
          </div>
          <div className="space-y-3">
            {!r ? (
              <EmptyState icon={ScanSearch} compact title="Aguardando" description="Deixe o rosto bem enquadrado e toque em Identificar." />
            ) : (
              <>
                <p className="text-sm">
                  {r.matched ? <strong className="text-green-600">Pessoa reconhecida</strong> : <strong className="text-amber-600">Sem correspondência</strong>} · limiar{" "}
                  {r.threshold} · {r.profilesCompared} perfis comparados em {r.tookMs} ms
                </p>
                {r.candidates.length === 0 && <p className="text-sm text-muted-foreground">Nenhum rosto cadastrado ainda.</p>}
                {r.candidates.map((c, i) => (
                  <Card key={c.memberId} className="border-0 shadow-sm">
                    <CardContent className="space-y-1.5 p-4">
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <Link to={`/pessoas/${c.memberId}`} className="truncate font-medium hover:underline">
                          {i + 1}. {c.fullName}
                        </Link>
                        <span className="tabular-nums">{(c.score * 100).toFixed(1)}%</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted">
                        <div
                          className={c.score >= r.threshold ? "h-full bg-green-500" : "h-full bg-amber-500"}
                          style={{ width: `${Math.max(0, Math.min(100, c.score * 100))}%` }}
                        />
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </>
            )}
          </div>
        </div>
      )}
    </PageShell>
  );
}
