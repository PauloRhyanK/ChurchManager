import { CheckCircle2, Loader2, RotateCcw, ScanFace, ThumbsDown, ThumbsUp, UserX } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PersonAvatar } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { errorText } from "../shared/helpers";
import { MemberSelect } from "../shared/MemberSelect";
import { faceApi, type IdentifyResult } from "./face-api";
import { FaceStage } from "./FaceStage";
import type { FaceAnalysis } from "./human";

export interface IdentifiedMember {
  id: string;
  name: string;
  photoUrl?: string | null;
  /** Similaridade de cosseno (−1 a 1). 0 quando a pessoa foi escolhida pelo nome. */
  score: number;
}

export interface IdentifiedInfo {
  /** A pessoa precisou de um toque de confirmação (pontuação na faixa de dúvida) ou foi escolhida pelo nome. */
  confirmed: boolean;
  /** Escolhida pela busca por nome (o rosto não foi reconhecido). */
  manual: boolean;
}

export interface FaceIdentifyPanelProps {
  /** Chamado quando uma pessoa é aceita. Se lançar erro, a mensagem aparece e a leitura recomeça. */
  onIdentified: (member: IdentifiedMember, info: IdentifiedInfo) => void | Promise<void>;
  /** IDs de pessoas: restringe a busca (ex.: inscritos do evento). Ausente = igreja toda. */
  candidates?: string[];
  /** Identifica um atrás do outro, sem fechar. */
  continuous?: boolean;
  /** Chamado ao terminar no modo de uma pessoa só (o diálogo fecha). */
  onFinished?: () => void;
  /** Acima de `limiar + margem` aceita sozinho; entre o limiar e isso pede um toque. Padrão 0,1. */
  safeMargin?: number;
  className?: string;
}

type Phase = "scanning" | "identifying" | "confirm" | "unknown" | "saving" | "done" | "error";

const STABLE_FRAMES = 3;
const DONE_MS = 2500;
const RETRY_MS = 8000;
const REPEAT_MS = 15000;

/** Câmera + identificação + confirmação. O motor de `FaceIdentifyDialog` e do quiosque de presença. */
export function FaceIdentifyPanel({ onIdentified, candidates, continuous = false, onFinished, safeMargin = 0.1, className }: FaceIdentifyPanelProps) {
  const [phase, setPhase] = useState<Phase>("scanning");
  const [result, setResult] = useState<IdentifyResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<IdentifiedMember | null>(null);
  const phaseRef = useRef<Phase>("scanning");
  const stable = useRef(0);
  const recent = useRef(new Map<string, number>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cb = useRef({ onIdentified, onFinished, candidates, continuous, safeMargin });
  cb.current = { onIdentified, onFinished, candidates, continuous, safeMargin };

  const go = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  }, []);
  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const rescan = useCallback(() => {
    clearTimer();
    stable.current = 0;
    setResult(null);
    setMessage(null);
    setAccepted(null);
    go("scanning");
  }, [go]);
  useEffect(() => () => clearTimer(), []);

  const accept = useCallback(
    async (m: IdentifiedMember, info: IdentifiedInfo) => {
      const last = recent.current.get(m.id);
      setAccepted(m);
      if (cb.current.continuous && last && Date.now() - last < REPEAT_MS) {
        setMessage("Já registrado agora há pouco");
        go("done");
        timer.current = setTimeout(rescan, DONE_MS);
        return;
      }
      go("saving");
      try {
        await cb.current.onIdentified(m, info);
        recent.current.set(m.id, Date.now());
        setMessage(null);
        go("done");
        if (cb.current.continuous) timer.current = setTimeout(rescan, DONE_MS);
        else timer.current = setTimeout(() => cb.current.onFinished?.(), 900);
      } catch (e) {
        setMessage(errorText(e));
        go("error");
        timer.current = setTimeout(rescan, DONE_MS + 1500);
      }
    },
    [go, rescan],
  );

  const identify = useCallback(
    async (embedding: number[]) => {
      go("identifying");
      try {
        const r = await faceApi.identify(embedding, undefined, cb.current.candidates);
        setResult(r);
        const best = r.candidates[0];
        if (r.matched && best) {
          const m = { id: best.memberId, name: best.fullName, photoUrl: best.photoUrl, score: best.score };
          if (best.score >= r.threshold + cb.current.safeMargin) await accept(m, { confirmed: false, manual: false });
          else go("confirm");
        } else {
          go("unknown");
          if (cb.current.continuous) timer.current = setTimeout(rescan, RETRY_MS);
        }
      } catch (e) {
        setMessage(errorText(e));
        go("error");
        timer.current = setTimeout(rescan, DONE_MS + 1500);
      }
    },
    [accept, go, rescan],
  );

  const onFrame = useCallback(
    (a: FaceAnalysis) => {
      if (phaseRef.current !== "scanning") return;
      if (a.problem === "ok" && a.embedding) {
        stable.current += 1;
        if (stable.current >= STABLE_FRAMES) {
          stable.current = 0;
          void identify(a.embedding);
        }
      } else stable.current = 0;
    },
    [identify],
  );

  const best = result?.candidates[0];
  const bestMember: IdentifiedMember | null = best ? { id: best.memberId, name: best.fullName, photoUrl: best.photoUrl, score: best.score } : null;

  return (
    <div className={cn("space-y-3", className)}>
      <FaceStage onFrame={onFrame} paused={phase !== "scanning"} />

      <div className="min-h-[7rem] rounded-xl border bg-card p-3" aria-live="polite">
        {phase === "scanning" && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <ScanFace className="h-4 w-4" aria-hidden="true" /> Olhe para a câmera. A identificação é automática.
          </p>
        )}
        {(phase === "identifying" || phase === "saving") && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {phase === "saving" ? "Registrando…" : "Identificando…"}
          </p>
        )}
        {phase === "done" && accepted && (
          <div className="flex items-center gap-3">
            <PersonAvatar name={accepted.name} photoUrl={accepted.photoUrl} size="lg" />
            <div className="min-w-0">
              <p className="truncate font-semibold">{accepted.name}</p>
              <p className="flex items-center gap-1 text-sm text-green-600">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {message ?? "Reconhecido"}
                {accepted.score > 0 && <span className="text-muted-foreground"> · {(accepted.score * 100).toFixed(0)}%</span>}
              </p>
            </div>
          </div>
        )}
        {phase === "confirm" && bestMember && (
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <PersonAvatar name={bestMember.name} photoUrl={bestMember.photoUrl} size="lg" />
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">É esta pessoa?</p>
                <p className="truncate font-semibold">{bestMember.name}</p>
                <p className="text-xs text-amber-600">Pontuação {(bestMember.score * 100).toFixed(1)}%: confirme antes de registrar.</p>
              </div>
            </div>
            <div className="flex gap-2">
              <Button className="flex-1 gap-2" onClick={() => void accept(bestMember, { confirmed: true, manual: false })} title="Confirmar: é esta pessoa">
                <ThumbsUp className="h-4 w-4" aria-hidden="true" /> Sim
              </Button>
              <Button variant="outline" className="flex-1 gap-2" onClick={() => go("unknown")} title="Não é esta pessoa">
                <ThumbsDown className="h-4 w-4" aria-hidden="true" /> Não
              </Button>
            </div>
          </div>
        )}
        {phase === "unknown" && (
          <div className="space-y-2" onFocusCapture={clearTimer} onPointerDownCapture={clearTimer}>
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-sm font-medium text-amber-600">
                <UserX className="h-4 w-4" aria-hidden="true" /> Não reconhecido
              </p>
              <Button size="sm" variant="ghost" className="gap-1" onClick={rescan} title="Tentar o rosto de novo" aria-label="Tentar de novo">
                <RotateCcw className="h-4 w-4" aria-hidden="true" /> <span className="hidden sm:inline">Tentar de novo</span>
              </Button>
            </div>
            <MemberSelect
              value={null}
              clearable={false}
              placeholder="Buscar pela pessoa pelo nome"
              onChange={(id, m) => {
                if (id && m) void accept({ id, name: m.fullName, photoUrl: m.photoUrl, score: 0 }, { confirmed: true, manual: true });
              }}
            />
          </div>
        )}
        {phase === "error" && <p className="text-sm text-destructive">{message ?? "Não foi possível concluir."}</p>}
      </div>
    </div>
  );
}
