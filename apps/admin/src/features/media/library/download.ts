import type { MediaAsset } from "../types";
import { libraryApi } from "./api";
import { canOpenFull } from "./library-rules";

/** Dispara o download no navegador; o link já vem como anexo (`attachment`). */
function saveFile(url: string, fileName: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.setAttribute("download", fileName);
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * "Baixar vários" (até 20; o pacote zip chega na etapa 8): pede o link do original de um arquivo,
 * dispara o download e só então passa ao próximo. O restrito de quem não é coordenação é pulado, e
 * o arquivo que falha conta como pulado sem parar os outros.
 */
export async function downloadMany(assets: MediaAsset[], access: { isAdmin: boolean }): Promise<{ done: number; skipped: number }> {
  let done = 0;
  let skipped = 0;
  for (const asset of assets) {
    if (!canOpenFull(asset, access)) {
      skipped += 1;
      continue;
    }
    try {
      const { url, fileName } = await libraryApi.download(asset.id, "original");
      saveFile(url, fileName);
      done += 1;
    } catch {
      skipped += 1;
    }
  }
  return { done, skipped };
}
