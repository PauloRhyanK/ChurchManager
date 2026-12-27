import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import MeetingFormPage from "./MeetingFormPage";

const cells = vi.hoisted(() => ({ meetingForm: vi.fn(), options: vi.fn(), meeting: vi.fn(), createMeeting: vi.fn() }));
const perms = vi.hoisted(() => ({ denied: [] as string[] }));
const face = vi.hoisted(() => ({
  recordUse: vi.fn(),
  candidates: [] as string[],
  identify: null as null | ((m: object, i: object) => Promise<void>),
}));

vi.mock("../shared/cells-api", () => ({ cellsApi: cells }));
vi.mock("@/components/layout/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/features/access/hooks/use-permissions", () => ({ usePermissions: () => ({ can: (m: string) => !perms.denied.includes(m) }) }));
vi.mock("@/features/members/shared", () => ({ MemberSelect: () => null }));
vi.mock("@/features/members/face", () => ({
  faceApi: { recordUse: face.recordUse },
  FaceIdentifyDialog: (p: { candidates: string[]; onIdentified: (m: object, i: object) => Promise<void> }) => {
    face.candidates = p.candidates;
    face.identify = p.onIdentified;
    return null;
  },
}));

function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <MemoryRouter initialEntries={["/celulas/c1/frequencia/nova"]}>
          <Routes>
            <Route path="/celulas/:id/frequencia/nova" element={<MeetingFormPage />} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}
const person = (name: string) => screen.getByRole("button", { name: new RegExp(name) });

beforeEach(() => {
  perms.denied = [];
  face.recordUse.mockReset().mockResolvedValue({ recorded: true });
  cells.options.mockResolvedValue({ lessons: [], branches: [], nodes: [], nodeTypes: [] });
  cells.meetingForm.mockResolvedValue({
    cellId: "c1", cellName: "Célula Esperança", suggestedDate: "2026-12-20", defaultSpeakerId: "ana",
    roster: [{ memberId: "ana", name: "Ana", leaderRole: "LEADER" }, { memberId: "beto", name: "Beto", leaderRole: null }],
  });
});

describe("MeetingFormPage: rosto", () => {
  it("marca o participante reconhecido e registra o uso uma vez, como presença de célula", async () => {
    open();
    await screen.findByText("Beto");
    expect(face.candidates).toEqual(["ana", "beto"]);
    await face.identify!({ id: "beto", name: "Beto", score: 0.8 }, { manual: false, confirmed: true });
    await face.identify!({ id: "beto", name: "Beto", score: 0.9 }, { manual: false, confirmed: false });
    await waitFor(() => expect(person("Beto")).toHaveAttribute("aria-pressed", "true"));
    expect(person("Ana")).toHaveAttribute("aria-pressed", "false");
    expect(face.recordUse).toHaveBeenCalledTimes(1);
    expect(face.recordUse).toHaveBeenCalledWith({
      memberId: "beto", context: "CELL_ATTENDANCE", contextId: "c1", contextLabel: "Célula Esperança · 20/12/2026", score: 0.8, confirmed: true,
    });
  });

  it("quem não é da célula não entra na presença nem gera registro", async () => {
    open();
    await screen.findByText("Beto");
    await expect(face.identify!({ id: "caio", name: "Caio", score: 0 }, { manual: true, confirmed: true })).rejects.toThrow(/Visitantes/);
    expect(face.recordUse).not.toHaveBeenCalled();
  });

  it("líder sem permissão para editar Pessoas vê o rosto desligado e marca à mão", async () => {
    perms.denied = ["MEMBERS"];
    open();
    expect(await screen.findByRole("button", { name: /exige permissão para editar Pessoas/ })).toBeDisabled();
    fireEvent.click(person("Beto"));
    expect(person("Beto")).toHaveAttribute("aria-pressed", "true");
  });
});

describe("MeetingFormPage: lição", () => {
  it("sem lição cadastrada, abre direto no tema livre", async () => {
    open();
    expect(await screen.findByPlaceholderText("Tema da reunião")).toBeInTheDocument();
  });

  it("com lição cadastrada, abre na lista da igreja", async () => {
    cells.options.mockResolvedValue({ lessons: [{ id: "l1", title: "Lição 1" }], branches: [], nodes: [], nodeTypes: [] });
    open();
    expect(await screen.findByText("Escolher a lição")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Tema da reunião")).toBeNull();
  });
});
