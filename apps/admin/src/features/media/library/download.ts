import type { MediaAsset } from "../types";
import { libraryApi } from "./api";
import { canOpenFull } from "./library-rules";

/** Pausa entre um download e o próximo (o navegador vê um pedido de cada vez). */
const GAP_MS = 1000;
/** Tempo que o iframe de cada download fica na página (basta a resposta começar a chegar). */
const IFRAME_TTL_MS = 60_000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Dispara o download num iframe escondido só dele. O link é de outro domínio (o navegador ignora o
 * atributo `download`) e vira download quando chega o cabeçalho `attachment`; no iframe próprio, o
 * próximo arquivo não cancela este, como faria um `<a>` clicado na mesma página.
 */
export function startDownload(url: string): void {
  const frame = document.createElement("iframe");
  frame.src = url;
  frame.style.display = "none";
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  document.body.appendChild(frame);
  setTimeout(() => frame.remove(), IFRAME_TTL_MS);
}

/**
 * "Baixar vários" (até 20; o pacote zip chega na etapa 8): pede o link do original de um arquivo,
 * dispara o download e só então passa ao próximo, com 1 s entre um disparo e outro. O restrito de
 * quem não é coordenação é pulado, e o arquivo que falha conta como pulado sem parar os outros.
 * `done` conta downloads iniciados: se o navegador bloquear vários downloads, a página não fica sabendo.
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
      const { url } = await libraryApi.download(asset.id, "original");
      if (done > 0) await wait(GAP_MS);
      startDownload(url);
      done += 1;
    } catch {
      skipped += 1;
    }
  }
  return { done, skipped };
}
