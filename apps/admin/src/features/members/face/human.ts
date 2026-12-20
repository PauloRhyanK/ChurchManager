import type { Human } from "@vladmandic/human";

/**
 * Biblioteca Human carregada sob demanda (fora do bundle principal). Os modelos ficam em
 * `public/models/human` e são servidos pelo próprio painel: nada vai a CDN nem a serviço externo.
 */
export const MODEL_NAME = "human-faceres";
export const MODEL_BASE = `${import.meta.env.BASE_URL ?? "/"}models/human/`;

let instance: Promise<Human> | null = null;
let version = "";

export function modelVersion(): string {
  return version || "3";
}

export function loadHuman(): Promise<Human> {
  if (!instance) {
    instance = (async () => {
      const { Human: HumanCtor } = await import("@vladmandic/human");
      const human = new HumanCtor({
        backend: "webgl",
        modelBasePath: MODEL_BASE,
        cacheSensitivity: 0,
        debug: false,
        async: true,
        filter: { enabled: true, equalization: false },
        face: {
          enabled: true,
          detector: { rotation: false, maxDetected: 3, minConfidence: 0.5, return: false },
          mesh: { enabled: true },
          iris: { enabled: false },
          description: { enabled: true },
          emotion: { enabled: false },
          antispoof: { enabled: false },
          liveness: { enabled: false },
          attention: { enabled: false },
        },
        body: { enabled: false },
        hand: { enabled: false },
        object: { enabled: false },
        gesture: { enabled: false },
        segmentation: { enabled: false },
      });
      version = String(human.version ?? "3");
      await human.load();
      await human.warmup();
      return human;
    })().catch((e) => {
      instance = null;
      throw e;
    });
  }
  return instance;
}

export type FaceProblem =
  | "none"
  | "many"
  | "small"
  | "dark"
  | "bright"
  | "angle"
  | "blur"
  | "ok";

export interface FaceAnalysis {
  problem: FaceProblem;
  message: string;
  /** Moldura em pixels do vídeo. */
  box: [number, number, number, number] | null;
  /** Ângulos em graus. */
  yaw: number;
  pitch: number;
  quality: number;
  embedding: number[] | null;
}

const MESSAGES: Record<FaceProblem, string> = {
  none: "Procurando o rosto…",
  many: "Só uma pessoa na imagem.",
  small: "Aproxime-se da câmera.",
  dark: "Pouca luz: vá para um lugar mais claro.",
  bright: "Luz forte demais no rosto.",
  angle: "Olhe de frente para a câmera.",
  blur: "Imagem tremida: fique parado.",
  ok: "Perfeito, fique assim.",
};

const MIN_FACE_RATIO = 0.22;
const MAX_ANGLE = 22;
const MIN_LUMA = 55;
const MAX_LUMA = 205;
const MIN_SHARPNESS = 25;

const work = typeof document !== "undefined" ? document.createElement("canvas") : null;

/** Brilho médio e nitidez (variância do laplaciano) do recorte do rosto. */
function lumaAndSharpness(video: HTMLVideoElement, box: [number, number, number, number]) {
  if (!work) return { luma: 128, sharp: 100 };
  const S = 64;
  work.width = S;
  work.height = S;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { luma: 128, sharp: 100 };
  const [x, y, w, h] = box;
  ctx.drawImage(video, Math.max(0, x), Math.max(0, y), w, h, 0, 0, S, S);
  const d = ctx.getImageData(0, 0, S, S).data;
  const g = new Float32Array(S * S);
  let sum = 0;
  for (let i = 0; i < S * S; i++) {
    g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    sum += g[i];
  }
  let m = 0;
  let m2 = 0;
  let n = 0;
  for (let yy = 1; yy < S - 1; yy++) {
    for (let xx = 1; xx < S - 1; xx++) {
      const i = yy * S + xx;
      const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - S] - g[i + S];
      m += l;
      m2 += l * l;
      n++;
    }
  }
  const mean = m / n;
  return { luma: sum / (S * S), sharp: m2 / n - mean * mean };
}

const RAD = 180 / Math.PI;

export async function analyze(human: Human, video: HTMLVideoElement): Promise<FaceAnalysis> {
  const empty = (problem: FaceProblem, box: FaceAnalysis["box"] = null): FaceAnalysis => ({
    problem,
    message: MESSAGES[problem],
    box,
    yaw: 0,
    pitch: 0,
    quality: 0,
    embedding: null,
  });
  const res = await human.detect(video);
  const faces = res.face ?? [];
  if (faces.length === 0) return empty("none");
  if (faces.length > 1) return empty("many", faces[0].box as FaceAnalysis["box"]);
  const f = faces[0];
  const box = f.box as [number, number, number, number];
  const base = empty("ok", box);
  base.yaw = (f.rotation?.angle?.yaw ?? 0) * RAD;
  base.pitch = (f.rotation?.angle?.pitch ?? 0) * RAD;
  base.embedding = f.embedding && f.embedding.length > 0 ? Array.from(f.embedding as ArrayLike<number>) : null;
  const ratio = box[2] / (video.videoWidth || 1);
  const { luma, sharp } = lumaAndSharpness(video, box);
  if (ratio < MIN_FACE_RATIO) return { ...base, problem: "small", message: MESSAGES.small };
  if (luma < MIN_LUMA) return { ...base, problem: "dark", message: MESSAGES.dark };
  if (luma > MAX_LUMA) return { ...base, problem: "bright", message: MESSAGES.bright };
  if (Math.abs(base.yaw) > MAX_ANGLE || Math.abs(base.pitch) > MAX_ANGLE) return { ...base, problem: "angle", message: MESSAGES.angle };
  if (sharp < MIN_SHARPNESS) return { ...base, problem: "blur", message: MESSAGES.blur };
  if (!base.embedding) return { ...base, problem: "none", message: MESSAGES.none };
  const q = Math.min(1, (f.faceScore ?? 0.8) * 0.5 + Math.min(1, ratio / 0.45) * 0.3 + Math.min(1, sharp / 120) * 0.2);
  return { ...base, quality: Math.round(q * 100) / 100 };
}
