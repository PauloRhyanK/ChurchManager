import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, RotateCcw, ScanFace, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { errorText } from "../shared/helpers";
import { membersApi } from "../shared/members-api";
import { SelectField } from "../shared/SelectField";
import { memberKeys } from "../shared/types";
import { faceApi, faceKeys } from "./face-api";
import { FaceStage, type StageHandle } from "./FaceStage";
import { MODEL_NAME, modelVersion, type FaceAnalysis } from "./human";

const MIN = 3;
const MAX = 5;
const HOLD_MS = 700;
const MIN_GAP_MS = 2500;
const MIN_POSE_DIFF = 4;

interface Sample {
  blob: Blob;
  url: string;
  embedding: number[];
  quality: number;
  yaw: number;
  pitch: number;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  memberId: string;
  memberName: string;
  /** Já existe consentimento de dados faciais vigente. */
  hasConsent: boolean;
}

const METHODS = [
  { value: "IN_PERSON", label: "Presencial" },
  { value: "DOCUMENT", label: "Termo assinado" },
];

/** Cadastrar rosto: termo e consentimento, captura guiada, conferência e gravação. */
export function FaceEnrollDialog({ open, onOpenChange, memberId, memberName, hasConsent }: Props) {
  const qc = useQueryClient();
  const [step, setStep] = useState<"consent" | "capture" | "review">(hasConsent ? "capture" : "consent");
  const [samples, setSamples] = useState<Sample[]>([]);
  const samplesRef = useRef<Sample[]>([]);
  samplesRef.current = samples;
  const steady = useRef<number | null>(null);
  const lastAt = useRef(0);
  const busy = useRef(false);
  const [method, setMethod] = useState("IN_PERSON");
  const [file, setFile] = useState<File | null>(null);

  const terms = useQuery({ queryKey: memberKeys.terms, queryFn: membersApi.terms, enabled: open && step === "consent" });
  const termText = terms.data?.items.find((t) => t.purpose === "BIOMETRICS");

  // Zera tudo ao abrir.
  useEffect(() => {
    if (open) {
      setStep(hasConsent ? "capture" : "consent");
      setFile(null);
      setMethod("IN_PERSON");
      setSamples((old) => {
        old.forEach((s) => URL.revokeObjectURL(s.url));
        return [];
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const consent = useMutation({
    mutationFn: () => faceApi.grantConsent(memberId, { method, grantedAt: null, file }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: memberKeys.all });
      toast.success("Consentimento registrado.");
      setStep("capture");
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const save = useMutation({
    mutationFn: () => faceApi.enroll(memberId, { name: MODEL_NAME, version: modelVersion() }, samples),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: memberKeys.all });
      void qc.invalidateQueries({ queryKey: faceKeys.status(memberId) });
      toast.success("Rosto cadastrado.");
      onOpenChange(false);
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const onFrame = useCallback((a: FaceAnalysis, handle: StageHandle) => {
    if (busy.current) return;
    if (a.problem !== "ok" || !a.embedding) {
      steady.current = null;
      return;
    }
    const now = Date.now();
    if (steady.current === null) steady.current = now;
    if (now - steady.current < HOLD_MS) return;
    const current = samplesRef.current;
    const far = current.every((s) => Math.hypot(s.yaw - a.yaw, s.pitch - a.pitch) >= MIN_POSE_DIFF);
    if (current.length > 0 && !far && now - lastAt.current < MIN_GAP_MS) return;
    if (current.length > 0 && now - lastAt.current < 900) return;
    busy.current = true;
    void handle
      .grab()
      .then((blob) => {
        if (!blob) return;
        const s: Sample = { blob, url: URL.createObjectURL(blob), embedding: a.embedding as number[], quality: a.quality, yaw: a.yaw, pitch: a.pitch };
        lastAt.current = Date.now();
        steady.current = null;
        setSamples((old) => (old.length >= MAX ? old : [...old, s]));
      })
      .finally(() => {
        busy.current = false;
      });
  }, []);

  // Cinco amostras: segue sozinho para a conferência.
  useEffect(() => {
    if (step === "capture" && samples.length >= MAX) setStep("review");
  }, [samples.length, step]);

  const removeAt = (i: number) =>
    setSamples((old) => {
      URL.revokeObjectURL(old[i].url);
      return old.filter((_, j) => j !== i);
    });
  const redo = () => {
    setSamples((old) => {
      old.forEach((s) => URL.revokeObjectURL(s.url));
      return [];
    });
    steady.current = null;
    lastAt.current = 0;
    setStep("capture");
  };

  const hint =
    samples.length === 0
      ? "Olhe de frente para a câmera."
      : "Agora vire a cabeça bem de leve, um pouco para cada lado.";

  return (
    <Dialog open={open} onOpenChange={(o) => !save.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScanFace className="h-5 w-5" aria-hidden="true" /> Cadastrar rosto
          </DialogTitle>
          <DialogDescription>{memberName}</DialogDescription>
        </DialogHeader>

        {step === "consent" && (
          <div className="space-y-4">
            <p className="text-sm font-medium">Termo de dados faciais{termText ? ` (v${termText.version})` : ""}</p>
            <div className="max-h-48 overflow-y-auto rounded-md bg-muted p-3 text-sm">{termText?.text ?? "Carregando termo…"}</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Como foi coletado</Label>
                <SelectField value={method} onChange={setMethod} options={METHODS} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="face-term-file">Termo assinado (opcional)</Label>
                <Input id="face-term-file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              A alternativa sem biometria continua disponível a qualquer momento. Revogar o consentimento apaga os dados faciais na hora.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancelar
              </Button>
              <Button disabled={!termText || consent.isPending} onClick={() => consent.mutate()}>
                {consent.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                Registrar e continuar
              </Button>
            </div>
          </div>
        )}

        {step === "capture" && (
          <div className="space-y-3">
            <FaceStage onFrame={onFrame} />
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span>{hint}</span>
                <span className="font-medium">
                  {samples.length}/{MAX}
                </span>
              </div>
              <Progress value={(samples.length / MAX) * 100} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-2">
                {samples.map((s, i) => (
                  <img key={s.url} src={s.url} alt={`Amostra ${i + 1}`} className="h-12 w-12 rounded-md object-cover" />
                ))}
              </div>
              <Button disabled={samples.length < MIN} onClick={() => setStep("review")}>
                <Check className="mr-2 h-4 w-4" aria-hidden="true" /> Concluir captura
              </Button>
            </div>
          </div>
        )}

        {step === "review" && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">Confira as fotos. Remova as que ficaram ruins ou refaça tudo.</p>
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
              {samples.map((s, i) => (
                <div key={s.url} className="relative">
                  <img src={s.url} alt={`Amostra ${i + 1}`} className="aspect-square w-full rounded-md object-cover" />
                  <IconButton
                    icon={Trash2}
                    label="Remover amostra"
                    variant="secondary"
                    className="absolute right-1 top-1 h-7 w-7"
                    onClick={() => removeAt(i)}
                  />
                </div>
              ))}
            </div>
            {samples.length < MIN && <p className="text-sm text-destructive">São necessárias pelo menos {MIN} fotos.</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={redo}>
                <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" /> Refazer
              </Button>
              {samples.length < MIN ? (
                <Button onClick={() => setStep("capture")}>Capturar mais</Button>
              ) : (
                <Button disabled={save.isPending} onClick={() => save.mutate()}>
                  {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                  Salvar rosto
                </Button>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
