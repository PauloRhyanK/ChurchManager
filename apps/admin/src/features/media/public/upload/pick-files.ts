import type { UploadPageData } from "./api";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const VIDEO_TYPES = ["video/mp4", "video/quicktime"];

export const acceptedTypes = (page: Pick<UploadPageData, "acceptVideo">) =>
  page.acceptVideo ? [...IMAGE_TYPES, ...VIDEO_TYPES] : IMAGE_TYPES;

/** Mesma foto escolhida de novo: nome e tamanho (a data muda a cada escolha em alguns celulares). */
export const fileKey = (file: { name: string; size: number }) => `${file.name}|${file.size}`;

/** Separa o que entra na fila do que fica de fora, com o motivo. A API confere tudo de novo. */
export function pickFiles(
  files: File[],
  page: Pick<UploadPageData, "acceptVideo" | "limits" | "maxFiles">,
  taken: ReadonlySet<string>,
  slots: number,
): { accepted: File[]; refused: string[]; repeated: number } {
  const types = acceptedTypes(page);
  const accepted: File[] = [];
  const refused: string[] = [];
  const seen = new Set(taken);
  let repeated = 0;
  for (const file of files) {
    const limit = VIDEO_TYPES.includes(file.type) ? page.limits.videoBytes : page.limits.imageBytes;
    if (!types.includes(file.type)) {
      refused.push(`${file.name}: envie em JPEG, PNG ou WebP${page.acceptVideo ? ", ou vídeo em MP4 ou MOV" : ""}.`);
    } else if (file.size === 0) {
      refused.push(`${file.name}: arquivo vazio.`);
    } else if (file.size > limit) {
      refused.push(`${file.name}: passa do tamanho máximo.`);
    } else if (seen.has(fileKey(file))) {
      repeated += 1;
    } else if (accepted.length >= slots) {
      refused.push(`${file.name}: passou do máximo de ${page.maxFiles} arquivos.`);
    } else {
      seen.add(fileKey(file));
      accepted.push(file);
    }
  }
  return { accepted, refused, repeated };
}
