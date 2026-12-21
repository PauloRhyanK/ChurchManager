/** Leitura do arquivo no navegador antes de abrir o envio: dimensões, duração e poster do vídeo. */
export interface FileProbe {
  width?: number;
  height?: number;
  durationSeconds?: number;
  poster?: Blob;
}

const PROBE_TIMEOUT_MS = 15_000;
const POSTER_MAX = 480;
const POSTER_AT_SECONDS = 1;
const POSTER_QUALITY = 0.8;

const RASTER_IMAGE = /^image\/(jpeg|png|webp)$/;

const dimension = (n: number) => (Number.isFinite(n) && n >= 1 ? Math.round(n) : undefined);

/** Nunca rejeita: o que não der para ler fica de fora (a leitura não pode falhar o envio). */
export async function probeFile(file: File): Promise<FileProbe> {
  if (typeof URL.createObjectURL !== "function") return {};
  const url = URL.createObjectURL(file);
  try {
    if (RASTER_IMAGE.test(file.type)) return await withTimeout(probeImage(url));
    if (file.type.startsWith("video/")) return await withTimeout(probeVideo(url));
    return {};
  } catch {
    return {};
  } finally {
    URL.revokeObjectURL(url);
  }
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Leitura do arquivo demorou demais.")), PROBE_TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

function probeImage(url: string): Promise<FileProbe> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: dimension(img.naturalWidth), height: dimension(img.naturalHeight) });
    img.onerror = () => reject(new Error("Imagem ilegível."));
    img.src = url;
  });
}

function probeVideo(url: string): Promise<FileProbe> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    const meta: FileProbe = {};
    video.onerror = () => (meta.width ? resolve(meta) : reject(new Error("Vídeo ilegível.")));
    video.onloadedmetadata = () => {
      meta.width = dimension(video.videoWidth);
      meta.height = dimension(video.videoHeight);
      if (Number.isFinite(video.duration) && video.duration >= 0) meta.durationSeconds = Math.round(video.duration);
      video.currentTime = Math.min(POSTER_AT_SECONDS, Number.isFinite(video.duration) ? video.duration / 2 : 0);
    };
    video.onseeked = () => {
      captureFrame(video)
        .then((poster) => resolve(poster ? { ...meta, poster } : meta))
        .catch(() => resolve(meta));
    };
    video.src = url;
  });
}

/** Quadro atual reduzido para caber em 480 × 480, em JPEG. */
function captureFrame(video: HTMLVideoElement): Promise<Blob | null> {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) return Promise.resolve(null);
  const scale = Math.min(1, POSTER_MAX / w, POSTER_MAX / h);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.resolve(null);
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/jpeg", POSTER_QUALITY));
}
