import { Camera, CameraOff, Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Human } from "@vladmandic/human";
import { cn } from "@/lib/utils";
import { SelectField } from "../shared/SelectField";
import { analyze, loadHuman, type FaceAnalysis } from "./human";

export interface StageHandle {
  /** Foto do quadro atual, em JPEG, com o lado maior em até 720 px (sem espelhar). */
  grab: () => Promise<Blob | null>;
}

interface Props {
  /** Chamado a cada quadro analisado (cerca de 5 a 10 por segundo). */
  onFrame: (a: FaceAnalysis, handle: StageHandle) => void;
  /** Pausa a análise sem desligar a câmera. */
  paused?: boolean;
  className?: string;
}

/** Câmera + moldura em tempo real + análise com Human. Tudo roda no navegador. */
export function FaceStage({ onFrame, paused = false, className }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const humanRef = useRef<Human | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string>("");
  const [analysis, setAnalysis] = useState<FaceAnalysis | null>(null);
  const [dims, setDims] = useState({ w: 640, h: 480 });
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const grab = useCallback(async (): Promise<Blob | null> => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return null;
    const scale = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(v.videoWidth * scale);
    c.height = Math.round(v.videoHeight * scale);
    c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
    return new Promise((resolve) => c.toBlob((b) => resolve(b), "image/jpeg", 0.9));
  }, []);

  // Carrega a biblioteca e os modelos uma vez.
  useEffect(() => {
    let alive = true;
    loadHuman()
      .then((h) => {
        if (alive) humanRef.current = h;
      })
      .catch(() => {
        if (alive) {
          setState("error");
          setError("Não foi possível carregar o reconhecimento facial neste navegador.");
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  // Liga a câmera (e religa ao trocar de câmera).
  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setState("error");
        setError("Este navegador não permite usar a câmera (é preciso abrir o painel por https).");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: deviceId
            ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const v = videoRef.current;
        if (v) {
          v.srcObject = stream;
          await v.play().catch(() => undefined);
        }
        const all = await navigator.mediaDevices.enumerateDevices();
        if (!cancelled) setDevices(all.filter((d) => d.kind === "videoinput"));
        setState("ready");
      } catch (e) {
        if (cancelled) return;
        setState("error");
        const name = (e as { name?: string })?.name;
        setError(
          name === "NotAllowedError"
            ? "Permita o uso da câmera no navegador para continuar."
            : name === "NotFoundError"
              ? "Nenhuma câmera encontrada neste aparelho."
              : "Não foi possível abrir a câmera.",
        );
      }
    }
    void start();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [deviceId]);

  // Laço de análise.
  useEffect(() => {
    if (state !== "ready") return;
    let stop = false;
    const handle: StageHandle = { grab };
    async function loop() {
      while (!stop) {
        const v = videoRef.current;
        const h = humanRef.current;
        if (v && h && v.readyState >= 2 && v.videoWidth > 0 && !pausedRef.current) {
          try {
            if (dims.w !== v.videoWidth || dims.h !== v.videoHeight) setDims({ w: v.videoWidth, h: v.videoHeight });
            const a = await analyze(h, v);
            if (stop) break;
            setAnalysis(a);
            onFrameRef.current(a, handle);
          } catch {
            /* quadro perdido: tenta o próximo */
          }
        }
        await new Promise((r) => setTimeout(r, 120));
      }
    }
    void loop();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, grab]);

  const ok = analysis?.problem === "ok";
  const box = analysis?.box;
  const mirrored = true;

  return (
    <div className={cn("space-y-2", className)}>
      <div
        className="relative mx-auto w-full max-w-xl overflow-hidden rounded-xl bg-black"
        style={{ aspectRatio: `${dims.w} / ${dims.h}` }}
      >
        <video
          ref={videoRef}
          muted
          playsInline
          className="absolute inset-0 h-full w-full object-cover"
          style={{ transform: mirrored ? "scaleX(-1)" : undefined }}
        />
        {box && (
          <div
            className={cn("absolute rounded-lg border-2 transition-colors", ok ? "border-green-400" : "border-amber-400")}
            style={{
              left: `${(mirrored ? 1 - (box[0] + box[2]) / dims.w : box[0] / dims.w) * 100}%`,
              top: `${(box[1] / dims.h) * 100}%`,
              width: `${(box[2] / dims.w) * 100}%`,
              height: `${(box[3] / dims.h) * 100}%`,
            }}
          />
        )}
        {state === "loading" && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/60 text-sm text-white">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Abrindo câmera e carregando modelos…
          </div>
        )}
        {state === "error" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 p-4 text-center text-sm text-white">
            <CameraOff className="h-6 w-6" aria-hidden="true" />
            {error}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={cn("flex items-center gap-1.5 text-sm", ok ? "font-medium text-green-600" : "text-muted-foreground")} aria-live="polite">
          <Camera className="h-4 w-4" aria-hidden="true" /> {state === "ready" ? (analysis?.message ?? MESSAGES_START) : "…"}
        </p>
        {devices.length > 1 && (
          <div className="w-56 max-w-full">
            <SelectField
              value={deviceId || devices[0]?.deviceId || ""}
              onChange={setDeviceId}
              options={devices.map((d, i) => ({ value: d.deviceId, label: d.label || `Câmera ${i + 1}` }))}
            />
          </div>
        )}
      </div>
    </div>
  );
}

const MESSAGES_START = "Procurando o rosto…";
