import { describe, expect, it, vi } from "vitest";
import type { WorshipRow } from "./document";
import { mergeSyncedJob, mergeSyncedTimes } from "./sync-merge";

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

  it("slide local SYNC sem tempo no servidor (nova sincronização limpou) fica sem tempo; MANUAL sem tempo no servidor fica", () => {
    const local = [row("a", { time: 12, timeSource: "SYNC" }), row("b", { time: 20, timeSource: "MANUAL" })];
    const server = [row("a"), row("b")];
    const merged = mergeSyncedTimes(local, server);
    expect(merged).not.toBe(local);
    expect(merged[0].time ?? null).toBeNull();
    expect(merged[0].timeSource).toBeUndefined();
    expect(merged[0]).toMatchObject({ id: "a", text: "a" });
    expect(merged[1]).toBe(local[1]);
  });

  it("ignora linhas que o servidor não tem ou sem tempo, e devolve o mesmo array sem mudança", () => {
    const local = [row("a"), row("x")];
    expect(mergeSyncedTimes(local, [row("a")])).toBe(local);
  });
});

describe("mergeSyncedJob", () => {
  const setup = (server: WorshipRow[], rows: WorshipRow[] = [row("a")]) => {
    const deps = {
      done: new Set<string>(),
      settled: vi.fn().mockResolvedValue(undefined),
      fetchSaved: vi.fn().mockResolvedValue(server),
      getRows: () => rows,
      apply: vi.fn(),
    };
    return deps;
  };
  const synced = [row("a", { time: 10, timeSource: "SYNC" })];

  it("job já concluído ao abrir junta uma vez; repetir o mesmo id não faz nada", async () => {
    const deps = setup(synced);
    expect(await mergeSyncedJob("j1", deps)).toBe(true);
    expect(await mergeSyncedJob("j1", deps)).toBe(false);
    expect(deps.apply).toHaveBeenCalledTimes(1);
    expect(deps.fetchSaved).toHaveBeenCalledTimes(1);
  });

  it("um segundo job (id novo) junta de novo", async () => {
    const deps = setup(synced);
    await mergeSyncedJob("j1", deps);
    await mergeSyncedJob("j2", deps);
    expect(deps.apply).toHaveBeenCalledTimes(2);
  });

  it("sem mudança, não aplica (e quem chama não mostra aviso)", async () => {
    const deps = setup([row("a")]);
    expect(await mergeSyncedJob("j1", deps)).toBe(false);
    expect(deps.apply).not.toHaveBeenCalled();
  });

  it("em erro libera o id para tentar de novo", async () => {
    const deps = setup(synced);
    deps.fetchSaved.mockRejectedValueOnce(new Error("rede"));
    await expect(mergeSyncedJob("j1", deps)).rejects.toThrow("rede");
    expect(await mergeSyncedJob("j1", deps)).toBe(true);
  });
});
