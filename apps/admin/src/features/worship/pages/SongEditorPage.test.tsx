import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Song } from "../api/worship-api";
import type { WorshipRow } from "../lib/document";
import SongEditorPage from "./SongEditorPage";

const ROUTER_FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };

const api = vi.hoisted(() => ({ fetchSong: vi.fn(), fetchSongSync: vi.fn(), saveSongRows: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("../api/worship-api", async (orig) => ({ ...(await orig<typeof import("../api/worship-api")>()), ...api }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/features/access/hooks/use-permissions", () => ({ usePermissions: () => ({ can: () => true }) }));
// O passo 1 em si não interessa aqui: só que o editor está nele.
vi.mock("../components/editor/LyricsStep", () => ({
  LyricsStep: ({ rows }: { rows: WorshipRow[] }) => (
    <ul aria-label="passo 1">
      {rows.map((r) => (
        <li key={r.id}>{`${r.id}:${r.time ?? "-"}:${r.timeSource ?? "-"}`}</li>
      ))}
    </ul>
  ),
}));

const song = (rows: WorshipRow[]): Song => ({
  id: "s1",
  title: "Luz da Manhã",
  artist: null,
  musicalKey: null,
  bpm: null,
  timeSignature: null,
  holyricsId: null,
  status: "NEEDS_TIMING",
  pending: ["TIMES"],
  slideCount: 1,
  audio: { url: "https://cdn/a.mp3", fileName: "a.mp3", durationSeconds: 60, sizeBytes: 1 },
  readyAt: null,
  updatedAt: "2026-12-06T10:00:00.000Z",
  rawLyrics: "Antes do sol",
  rows,
  referenceYoutubeId: null,
  createdAt: "2026-12-06T10:00:00.000Z",
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("SongEditorPage — sincronização", () => {
  it("job DONE junta os tempos mesmo com o editor no passo 1", async () => {
    const base: WorshipRow = { id: "a", type: "lyric", text: "Antes do sol", part: { kind: "VERSE", mood: null } };
    api.fetchSong
      .mockResolvedValueOnce(song([base]))
      .mockResolvedValue(song([{ ...base, time: 4.2, timeSource: "SYNC" }]));
    api.fetchSongSync.mockResolvedValue({
      enabled: true,
      job: { id: "j1", status: "DONE", error: null, matchedSlides: 1, totalSlides: 1, finishedAt: "2026-12-06T10:01:00Z" },
    });
    api.saveSongRows.mockImplementation(async (_id: string, rows: WorshipRow[]) => song(rows));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/cultos/musicas/s1"]} future={ROUTER_FUTURE}>
          <Routes>
            <Route path="/cultos/musicas/:id" element={<SongEditorPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByLabelText("passo 1")).toBeInTheDocument();
    expect(await screen.findByText("a:4.2:SYNC")).toBeInTheDocument();
    expect(api.fetchSongSync).toHaveBeenCalledWith("s1");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Tempos sincronizados aplicados."));
  });
});
