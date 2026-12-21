import { api } from "@/lib/api";
import { putToStorage } from "../../upload/upload-client";

/** Confere tipo e tamanho antes de subir; devolve a frase de erro ou `null` se o arquivo serve. */
export function checkAttachment(file: File, maxBytes: number): string | null {
  const okType = file.type === "application/pdf" || file.type.startsWith("image/");
  if (!okType) return `"${file.name}": envie uma imagem ou um PDF.`;
  if (file.size > maxBytes) return `"${file.name}": o arquivo passa de ${Math.round(maxBytes / 1_048_576)} MB.`;
  if (file.size === 0) return `"${file.name}": o arquivo está vazio.`;
  return null;
}

/**
 * Anexo do briefing público, em três passos: abrir (com o `formToken` no corpo), `PUT` ao storage
 * (`putToStorage` da etapa 0; o tamanho exato do arquivo está preso na URL assinada) e concluir.
 * Não usa `useMediaUpload`: ele consulta `GET /assets/status` (rota do painel) com o token na query.
 */
export async function uploadBriefingAttachment(
  uploadBase: string,
  formToken: string,
  file: File,
  onProgress: (sentBytes: number) => void,
  signal: AbortSignal,
): Promise<{ assetId: string }> {
  const contentType = file.type || "application/octet-stream";
  const { data: begun } = await api.post<{ assetId: string; uploadUrl: string }>(uploadBase, {
    fileName: file.name,
    contentType,
    sizeBytes: file.size,
    formToken,
  });
  await putToStorage(begun.uploadUrl, file, contentType, onProgress, signal);
  await api.post(`${uploadBase}/${encodeURIComponent(begun.assetId)}/complete`, { formToken });
  return { assetId: begun.assetId };
}
