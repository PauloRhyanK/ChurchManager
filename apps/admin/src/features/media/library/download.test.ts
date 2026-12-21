import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./api", () => ({ libraryApi: { download: vi.fn() } }));

import type { MediaAsset } from "../types";
import { libraryApi } from "./api";
import { downloadMany } from "./download";

const asset = (id: string, usage: MediaAsset["usage"]) => ({ id, usage }) as MediaAsset;

describe("baixar vários", () => {
  afterEach(() => vi.restoreAllMocks());

  it("um por vez; pula o restrito de quem não é coordenação e segue depois de uma falha", async () => {
    const log: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      log.push(`baixou ${this.getAttribute("download")}`);
    });
    vi.mocked(libraryApi.download).mockImplementation(async (id) => {
      log.push(`pediu ${id}`);
      await new Promise((r) => setTimeout(r, 0));
      if (id === "b") throw new Error("falhou");
      return { url: `https://arquivos.example/${id}`, fileName: `${id}.jpg`, expiresAt: "" };
    });

    const result = await downloadMany([asset("a", "INTERNAL"), asset("r", "RESTRICTED"), asset("b", "PUBLISHABLE"), asset("c", "INTERNAL")], { isAdmin: false });

    expect(result).toEqual({ done: 2, skipped: 2 });
    expect(log).toEqual(["pediu a", "baixou a.jpg", "pediu b", "pediu c", "baixou c.jpg"]);
    expect(vi.mocked(libraryApi.download).mock.calls[0]).toEqual(["a", "original"]);
    expect(await downloadMany([asset("r", "RESTRICTED")], { isAdmin: true })).toEqual({ done: 1, skipped: 0 });
  });
});
