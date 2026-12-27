import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { MediaAsset } from "../types";

const ROUTER_FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };
const ASSETS = "/admin/tenants/me/media/assets";

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
// Quem pode o quê na Mídia; ministérios e eventos ficam sem permissão (os campos somem).
const perms = vi.hoisted(() => ({ isAdmin: false, isTeam: true }));

vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), api: http }));
vi.mock("@/features/access/hooks/use-permissions", () => ({
  usePermissions: () => ({
    can: (module: string, level: string) =>
      module === "MEDIA" ? level === "VIEW" || perms.isTeam : module === "MEDIA_ADMIN" && perms.isAdmin,
  }),
}));
vi.mock("@/components/layout/DashboardLayout", () => ({
  DashboardLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import AssetDetailPage from "./AssetDetailPage";

const ASSET: MediaAsset = {
  id: "a1",
  kind: "PHOTO",
  status: "ACTIVE",
  usage: "INTERNAL",
  source: "TEAM",
  title: "Culto de domingo",
  description: null,
  originalName: "IMG_0001.jpg",
  contentType: "image/jpeg",
  sizeBytes: 8_600_000,
  width: 6000,
  height: 4000,
  durationSeconds: null,
  // 22h de 14/11 em Brasília.
  capturedAt: "2026-11-15T01:00:00.000Z",
  cameraModel: null,
  collection: null,
  tags: [{ id: "t1", name: "louvor" }],
  ministryId: null,
  eventId: null,
  worshipServiceId: null,
  creditName: null,
  creditContact: null,
  uploadedBy: { id: "u1", name: "Pessoa de teste" },
  urls: { thumb: "https://t", web: "https://w" },
  processingError: null,
  createdAt: "2026-11-15T12:00:00.000Z",
  updatedAt: "2026-11-15T12:00:00.000Z",
  archivedAt: null,
};

function renderDetail({ asset = ASSET, access = { isAdmin: false, isTeam: true } }: { asset?: MediaAsset; access?: typeof perms } = {}) {
  Object.assign(perms, access);
  http.get.mockImplementation(async (url: string) => {
    if (url === `${ASSETS}/${asset.id}`) return { data: asset };
    if (url === "/admin/tenants/me/media/collections") return { data: [] };
    throw new Error(`GET inesperado: ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MemoryRouter future={ROUTER_FUTURE} initialEntries={[`/midia/acervo/${asset.id}`]}>
          <Routes>
            <Route path="/midia/acervo/:id" element={<AssetDetailPage />} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("AssetDetailPage", () => {
  it("restrito sem coordenação: cadeado no lugar da imagem e nenhum botão de baixar ou de excluir", async () => {
    renderDetail({ asset: { ...ASSET, usage: "RESTRICTED", urls: { thumb: "https://t", web: null } }, access: { isAdmin: false, isTeam: true } });
    expect(await screen.findByText("Arquivo restrito à coordenação")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Culto de domingo" })).toHaveAttribute("src", "https://t"); // a miniatura, sob o cadeado
    expect(screen.queryByRole("button", { name: /baixar|excluir/i })).toBeNull();
  });

  // Reenviar o que não mudou perderia dados (a data só com o dia apagaria a hora em que foi tirada).
  it("salvar manda só o que a pessoa mudou; a data mostrada é o dia em Brasília", async () => {
    http.patch.mockImplementation(async (_url: string, body: object) => ({ data: { ...ASSET, ...body, updatedAt: "2026-11-16T12:00:00.000Z" } }));
    renderDetail();
    const title = await screen.findByLabelText("Título");
    expect(screen.getByLabelText("Tirada em")).toHaveValue("2026-11-14");

    fireEvent.change(title, { target: { value: "Batismo" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() => expect(http.patch).toHaveBeenCalledWith(`${ASSETS}/a1`, { title: "Batismo" }));
    expect(http.patch).toHaveBeenCalledTimes(1);
    expect(http.put).not.toHaveBeenCalled();
  });
});
