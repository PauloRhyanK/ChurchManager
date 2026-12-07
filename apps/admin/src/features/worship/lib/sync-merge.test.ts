import { describe, expect, it } from "vitest";
import type { WorshipRow } from "./document";
import { mergeSyncedTimes, syncMergeDue } from "./sync-merge";

const row = (id: string, over: Partial<WorshipRow> = {}): WorshipRow => ({ id, type: "lyric", text: id, ...over });

describe("mergeSyncedTimes", () => {
  it("editor sujo: mantém a marcação MANUAL e a edição de texto, adota SYNC para slides sem tempo ou SYNC", () => {
    const local = [
      row("a", { text: "editado", time: 5, timeSource: "MANUAL" }),
      row("b"),
      row("c", { time: 30, timeSource: "SYNC" }),
      row("d", { time: 40, timeSource: "AI" }),
    ];
    const server = [
      row("a", { time: 10, timeSource: "SYNC" }),
      row("b", { time: 20, timeSource: "SYNC" }),
      row("c", { time: 31.5, timeSource: "SYNC" }),
      row("d", { time: 41, timeSource: "SYNC" }),
    ];
    const merged = mergeSyncedTimes(local, server);
    expect(merged[0]).toEqual(local[0]);
    expect(merged[1]).toMatchObject({ time: 20, timeSource: "SYNC" });
    expect(merged[2]).toMatchObject({ time: 31.5, timeSource: "SYNC" });
    expect(merged[3]).toEqual(local[3]);
  });

  it("ignora linhas que o servidor não tem ou sem tempo, e devolve o mesmo array sem mudança", () => {
    const local = [row("a"), row("x")];
    expect(mergeSyncedTimes(local, [row("a")])).toBe(local);
  });
});

describe("syncMergeDue", () => {
  const loaded = Date.parse("2026-12-06T10:00:00Z");
  it("só quando terminou depois do carregamento", () => {
    expect(syncMergeDue("2026-12-06T10:00:05Z", loaded)).toBe(true);
    expect(syncMergeDue("2026-12-06T09:59:00Z", loaded)).toBe(false);
    expect(syncMergeDue(null, loaded)).toBe(false);
  });
});
