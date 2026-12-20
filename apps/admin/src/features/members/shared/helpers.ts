import axios from "axios";
import { getApiErrorMessage } from "@/lib/api";

/** Texto de erro para toast; o 503 do storage privado traz a mensagem do servidor ("não configurado"). */
export function errorText(err: unknown): string {
  if (axios.isAxiosError(err) && err.response?.status === 503) {
    const m = (err.response.data as { message?: string } | undefined)?.message;
    if (m) return m;
  }
  return getApiErrorMessage(err);
}

/** Texto aparado ou `null`, para o corpo de escrita. */
export const nn = (s: string | null | undefined): string | null => (s && s.trim() ? s.trim() : null);

/** Reduz a foto no navegador (lado maior 1024 px, JPEG) para caber no limite de 5 MB do envio. */
export async function shrinkImage(file: File, maxSide = 1024): Promise<Blob> {
  if (!file.type.startsWith("image/")) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  return blob ?? file;
}
