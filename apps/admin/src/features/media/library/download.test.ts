import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./api", () => ({ libraryApi: { download: vi.fn() } }));

import type { MediaAsset } from "../types";
import { libraryApi } from "./api";
import { downloadMany } from "./download";

const asset = (id: string, usage: MediaAsset["usage"]) => ({ id, usage }) as MediaAsset;

/** Roda os relógios falsos até a promessa terminar (respostas da API, pausa e limpeza dos iframes). */
async function settle<T>(promise: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return promise;
}

describe("baixar vários", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("um por vez, cada um no seu iframe e com pausa entre eles; pula o restrito de quem não é coordenação e segue depois de uma falha", async () => {
    vi.useFakeTimers();
    const t0 = Date.now();
    const log: string[] = [];
    const append = document.body.appendChild.bind(document.body);
    vi.spyOn(document.body, "appendChild").mockImplementation(<T extends Node>(node: T): T => {
      if (node instanceof HTMLIFrameElement) log.push(`baixou ${node.src} @${Date.now() - t0}`);
      return append(node);
    });
    vi.mocked(libraryApi.download).mockImplementation(async (id) => {
      log.push(`pediu ${id} @${Date.now() - t0}`);
      await new Promise((r) => setTimeout(r, 0));
      if (id === "b") throw new Error("falhou");
      return { url: `https://arquivos.example/${id}`, fileName: `${id}.jpg`, expiresAt: "" };
    });

    const result = await settle(
      downloadMany([asset("a", "INTERNAL"), asset("r", "RESTRICTED"), asset("b", "PUBLISHABLE"), asset("c", "INTERNAL")], { isAdmin: false }),
    );

    expect(result).toEqual({ done: 2, skipped: 2 });
    expect(log).toEqual([
      "pediu a @0",
      "baixou https://arquivos.example/a @0",
      "pediu b @0",
      "pediu c @0",
      "baixou https://arquivos.example/c @1000",
    ]);
    expect(vi.mocked(libraryApi.download).mock.calls[0]).toEqual(["a", "original"]);
    // Os iframes saem da página depois de um tempo.
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
    expect(await settle(downloadMany([asset("r", "RESTRICTED")], { isAdmin: true }))).toEqual({ done: 1, skipped: 0 });
  });
});
