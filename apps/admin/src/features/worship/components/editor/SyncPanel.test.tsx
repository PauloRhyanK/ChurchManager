import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncJob } from "../../api/worship-api";
import { useSongSync } from "../../hooks/use-song-sync";
import { SyncPanel } from "./SyncPanel";

const fetchSongSync = vi.fn();
const requestSongSync = vi.fn();
vi.mock("../../api/worship-api", () => ({
  fetchSongSync: (...args: unknown[]) => fetchSongSync(...args),
  requestSongSync: (...args: unknown[]) => requestSongSync(...args),
}));

const job = (over: Partial<SyncJob> = {}): SyncJob => ({
  id: "j1",
  status: "QUEUED",
  error: null,
  matchedSlides: null,
  totalSlides: null,
  finishedAt: null,
  ...over,
});

/** O painel com o hook que o editor usa (no editor, o hook vive na página). */
function Harness({ hasAudio, saveNow, onDone }: { hasAudio: boolean; saveNow: () => Promise<boolean>; onDone: (id: string) => void }) {
  const sync = useSongSync("s1", { active: true, saveNow, onDone });
  return <SyncPanel sync={sync} hasAudio={hasAudio} />;
}

function setup(props: { hasAudio?: boolean } = {}) {
  const onDone = vi.fn();
  const saveNow = vi.fn().mockResolvedValue(true);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Harness hasAudio={props.hasAudio ?? true} saveNow={saveNow} onDone={onDone} />
    </QueryClientProvider>,
  );
  return { onDone, saveNow, client };
}

beforeEach(() => {
  fetchSongSync.mockReset();
  requestSongSync.mockReset();
});

describe("SyncPanel", () => {
  it("mostra o estado de cada status", async () => {
    const cases: [SyncJob, RegExp][] = [
      [job({ status: "QUEUED" }), /Na fila/],
      [job({ status: "TRANSCRIBING" }), /Transcrevendo…/],
      [job({ status: "ALIGNING" }), /Alinhando…/],
      [job({ status: "DONE", matchedSlides: 7, totalSlides: 9 }), /Tempos sugeridos: 7 de 9 slides/],
    ];
    for (const [j, text] of cases) {
      fetchSongSync.mockResolvedValue({ enabled: true, job: j });
      const { unmount } = renderAndUnmount();
      expect(await screen.findByText(text)).toBeInTheDocument();
      unmount();
    }
  });

  it("botão desabilitado sem áudio com o motivo", async () => {
    fetchSongSync.mockResolvedValue({ enabled: true, job: null });
    setup({ hasAudio: false });
    expect(await screen.findByText("Envie o áudio-guia primeiro")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sincronizar com o áudio" })).toBeDisabled();
  });

  it("botão desabilitado quando enabled=false", async () => {
    fetchSongSync.mockResolvedValue({ enabled: false, job: null });
    setup();
    expect(await screen.findByText("Sincronização indisponível neste ambiente")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sincronizar com o áudio" })).toBeDisabled();
  });

  it("clicar salva antes de pedir", async () => {
    fetchSongSync.mockResolvedValue({ enabled: true, job: null });
    requestSongSync.mockResolvedValue(job());
    const { saveNow } = setup();
    const button = await screen.findByRole("button", { name: "Sincronizar com o áudio" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByText(/Na fila/)).toBeInTheDocument();
    expect(saveNow).toHaveBeenCalledTimes(1);
    expect(requestSongSync).toHaveBeenCalledWith("s1");
    expect(saveNow.mock.invocationCallOrder[0]).toBeLessThan(requestSongSync.mock.invocationCallOrder[0]);
  });

  it("não pede se o salvamento falhar", async () => {
    fetchSongSync.mockResolvedValue({ enabled: true, job: null });
    const { saveNow } = setup();
    saveNow.mockResolvedValue(false);
    const button = await screen.findByRole("button", { name: "Sincronizar com o áudio" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByText(/Não foi possível salvar/)).toBeInTheDocument();
    expect(requestSongSync).not.toHaveBeenCalled();
  });

  it("chama onDone uma vez ao passar para DONE", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchSongSync.mockResolvedValue({ enabled: true, job: job({ status: "ALIGNING" }) });
      const { onDone } = setup();
      await screen.findByText(/Alinhando…/);
      expect(onDone).not.toHaveBeenCalled();
      fetchSongSync.mockResolvedValue({ enabled: true, job: job({ status: "DONE", matchedSlides: 3, totalSlides: 3, finishedAt: "2026-12-06T10:00:00Z" }) });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5100);
      });
      expect(await screen.findByText(/Tempos sugeridos: 3 de 3 slides/)).toBeInTheDocument();
      expect(onDone).toHaveBeenCalledTimes(1);
      expect(onDone).toHaveBeenCalledWith("j1");
      const calls = fetchSongSync.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(11000);
      });
      expect(fetchSongSync.mock.calls.length).toBe(calls);
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("job que já abriu concluído avisa uma vez com o id do job", async () => {
    fetchSongSync.mockResolvedValue({
      enabled: true,
      job: job({ status: "DONE", matchedSlides: 1, totalSlides: 2, finishedAt: "2026-12-06T11:00:00Z" }),
    });
    const { onDone } = setup();
    await screen.findByText(/Tempos sugeridos: 1 de 2 slides/);
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onDone).toHaveBeenCalledWith("j1");
  });

  it("mostra a mensagem do erro em FAILED e oferece tentar de novo", async () => {
    fetchSongSync.mockResolvedValue({ enabled: true, job: job({ status: "FAILED", error: "Áudio muito longo" }) });
    setup();
    expect(await screen.findByText("Falhou: Áudio muito longo")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeEnabled();
  });
});

function renderAndUnmount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Harness hasAudio saveNow={vi.fn().mockResolvedValue(true)} onDone={vi.fn()} />
    </QueryClientProvider>,
  );
}
