import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { httpError, renderMediaRoutesAt } from "../settings/test-utils";
import type { Album, AlbumPhoto } from "./types";

const perms = vi.hoisted(() => ({ modules: {} as Record<string, "VIEW" | "EDIT" | null> }));
const api = vi.hoisted(() => ({
  list: vi.fn(),
  sources: vi.fn(),
  create: vi.fn(),
  get: vi.fn(),
  transition: vi.fn(),
  close: vi.fn(),
  rewatermark: vi.fn(),
  photos: vi.fn(),
  batch: vi.fn(),
  reprocess: vi.fn(),
}));

const queue = vi.hoisted(() => ({ items: [] as object[] }));
vi.mock("../upload/useMediaUpload", () => ({
  useMediaUpload: () => ({ ...queue, add: vi.fn(), cancel: vi.fn(), retry: vi.fn(), clearFinished: vi.fn(), online: true, busy: false }),
}));
vi.mock("./api", async (orig) => ({ ...(await orig<typeof import("./api")>()), photosApi: api }));
vi.mock("@/components/layout/DashboardLayout", () => ({
  DashboardLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/features/access/hooks/use-permissions", () => ({
  usePermissions: () => ({
    can: (module: string, level: string) => {
      const granted = perms.modules[module] ?? null;
      return granted === "EDIT" || (granted === "VIEW" && level === "VIEW");
    },
  }),
}));

const album = (over: Partial<Album> = {}): Album => ({
  id: "a1",
  title: "Culto de domingo",
  date: "2026-12-20",
  source: null,
  status: "CURATION",
  displayState: "CURATION",
  coverUrl: null,
  counts: { photos: 412, uploading: 0, processing: 0, failed: 0, highlights: 24, excluded: 0 },
  uploadsClosedAt: null,
  readyAt: null,
  closesAt: null,
  closedAt: null,
  closeStats: null,
  createdBy: null,
  createdAt: "2026-12-20T12:00:00.000Z",
  permissions: { canUpload: false, canCurate: true, canClose: true },
  ...over,
});
const photo = (id: string, over: Partial<AlbumPhoto> = {}) =>
  ({
    id,
    highlight: false,
    excluded: false,
    excludeReason: null,
    curatedBy: null,
    curatedAt: null,
    watermarkUrl: `https://img.test/${id}-marca.jpg`,
    asset: {
      id: `as-${id}`,
      title: `Foto ${id}`,
      originalName: `${id}.jpg`,
      status: "ACTIVE",
      processingError: null,
      urls: { thumb: `https://img.test/${id}-thumb.jpg`, web: `https://img.test/${id}-web.jpg` },
    },
    ...over,
  }) as AlbumPhoto;
const pageOf = (items: AlbumPhoto[], total = items.length, page = 1) => ({ items, total, page, limit: 100 });
const key = (k: string) => act(() => void fireEvent.keyDown(window, { key: k }));

beforeEach(() => {
  vi.clearAllMocks();
  queue.items = [];
  perms.modules = { MEDIA_PHOTOS: "EDIT", MEDIA_ADMIN: "EDIT" };
  api.get.mockResolvedValue(album());
  api.photos.mockResolvedValue(pageOf([photo("p1"), photo("p2"), photo("p3")]));
  api.batch.mockImplementation(async (_album: string, ids: string[]) => ({ updated: ids.length }));
});

describe("encerrar", () => {
  it("diz quantas fotos vão ser apagadas e só chama a API depois de confirmar", async () => {
    api.close.mockResolvedValue(album({ status: "CLOSED", displayState: "CLOSING" }));
    renderMediaRoutesAt("/fotos/a1");
    fireEvent.click(await screen.findByRole("button", { name: "Encerrar álbum" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Encerrar apaga 388 fotos do álbum. Os 24 destaques continuam no acervo. Não tem volta.");
    expect(api.close).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Encerrar" }));
    await waitFor(() => expect(api.close).toHaveBeenCalledWith("a1"));
  });

  it("quem não é da coordenação não vê o botão", async () => {
    perms.modules = { MEDIA_PHOTOS: "EDIT" };
    api.get.mockResolvedValue(album({ permissions: { canUpload: false, canCurate: true, canClose: false } }));
    renderMediaRoutesAt("/fotos/a1");
    expect(await screen.findByRole("button", { name: "Concluir curadoria" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Encerrar álbum" })).toBeNull();
  });
});

describe("envio", () => {
  it("arquivo que chegou e não pôde ser processado aparece uma vez só; o repetido não é falha", async () => {
    const item = { sizeBytes: 1, state: "failed", progress: 100, thumbUrl: null };
    queue.items = [
      { ...item, localId: "l1", name: "ruim.jpg", assetId: "as-ruim", error: "Arquivo não é do tipo informado." },
      { ...item, localId: "l2", name: "igual.jpg", assetId: null, error: "Já estava no álbum." },
      { ...item, localId: "l3", name: "rede.jpg", assetId: "as-rede", error: "Não foi possível enviar o arquivo. Tente de novo." },
    ];
    api.get.mockResolvedValue(album({ status: "OPEN", displayState: "RECEIVING", counts: { ...album().counts, failed: 1 } }));
    api.photos.mockResolvedValue(pageOf([photo("ruim", { asset: { ...photo("ruim").asset, status: "FAILED" } })]));
    renderMediaRoutesAt("/fotos/a1");
    expect(await screen.findByText("Falharam")).toBeInTheDocument();
    expect(screen.getAllByText("ruim.jpg")).toHaveLength(1);
    expect(screen.getByText("rede.jpg")).toBeInTheDocument();
    expect(screen.queryByText("igual.jpg")).toBeNull();
    expect(screen.getByText("1 foto já estava no álbum.")).toBeInTheDocument();
  });
});

describe("curadoria", () => {
  it("apagar pede confirmação e manda só as marcadas", async () => {
    renderMediaRoutesAt("/fotos/a1?aba=curadoria");
    fireEvent.click(await screen.findByRole("checkbox", { name: "Selecionar Foto p1" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar Foto p3" }));
    fireEvent.click(screen.getByRole("button", { name: "Apagar" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Apagar 2 fotos?");
    expect(api.batch).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Apagar" }));
    await waitFor(() => expect(api.batch).toHaveBeenCalledWith("a1", ["p1", "p3"], "DELETE"));
  });

  it("visualizador: X pergunta o motivo, depois repete; Z desfaz só a última", async () => {
    renderMediaRoutesAt("/fotos/a1?aba=curadoria");
    fireEvent.click((await screen.findAllByRole("button", { name: "Abrir" }))[0]);
    await screen.findByText("1 de 3");
    key("x");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Criança em destaque" }));
    await waitFor(() => expect(api.batch).toHaveBeenLastCalledWith("a1", ["p1"], "EXCLUDE", "MINOR"));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    key("ArrowRight");
    await screen.findByText("2 de 3");
    key("x");
    await waitFor(() => expect(api.batch).toHaveBeenLastCalledWith("a1", ["p2"], "EXCLUDE", "MINOR"));
    key("z");
    await waitFor(() => expect(api.batch).toHaveBeenLastCalledWith("a1", ["p2"], "RESTORE", undefined));
    key("z");
    key("d");
    await waitFor(() => expect(api.batch).toHaveBeenLastCalledWith("a1", ["p2"], "HIGHLIGHT", undefined));
    expect(api.batch).toHaveBeenCalledTimes(4);
  });

  it("numa visão filtrada, carregar mais depois de tirar fotos não pula nenhuma", async () => {
    // Com 100 por página e 101 na oferta: tirar uma da primeira puxa a 101ª para ela.
    const all = Array.from({ length: 101 }, (_, i) => photo(`f${i}`));
    const out = new Set<string>();
    api.photos.mockImplementation(async (_id: string, { page = 1 }: { page?: number }) => {
      const offered = all.filter((p) => !out.has(p.id));
      return pageOf(offered.slice((page - 1) * 100, page * 100), offered.length, page);
    });
    api.batch.mockImplementation(async (_album: string, ids: string[]) => {
      ids.forEach((id) => out.add(id));
      return { updated: ids.length };
    });
    renderMediaRoutesAt("/fotos/a1?aba=curadoria");
    fireEvent.click(await screen.findByRole("radio", { name: /Na oferta/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Selecionar Foto f0" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Fora da oferta" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Qualidade" }));
    await waitFor(() => expect(screen.queryByRole("checkbox", { name: "Selecionar Foto f0" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Carregar mais", hidden: true }));
    expect(await screen.findByRole("checkbox", { name: "Selecionar Foto f100", hidden: true })).toBeInTheDocument();
  }, 20_000);

  it("ação recusada: a foto volta ao que está gravado", async () => {
    api.batch.mockRejectedValue(httpError(409, { message: "O álbum está pronto e não aceita esta ação. Recarregue a página." }));
    renderMediaRoutesAt("/fotos/a1?aba=curadoria");
    fireEvent.click(await screen.findByRole("checkbox", { name: "Selecionar Foto p1" }));
    fireEvent.click(screen.getByRole("button", { name: "Destaque" }));
    await waitFor(() => expect(api.photos.mock.calls.length).toBeGreaterThan(1));
    await waitFor(() => expect(screen.queryByRole("img", { name: "Destaque" })).toBeNull());
  });
});

describe("acesso", () => {
  it("só com MEDIA a rota não abre", async () => {
    perms.modules = { MEDIA: "EDIT" };
    renderMediaRoutesAt("/fotos");
    await act(async () => undefined);
    expect(api.list).not.toHaveBeenCalled();
  });

  it("culto que já ganhou álbum leva a ele", async () => {
    const culto = { type: "WORSHIP_SERVICE", id: "c1", title: "Culto", date: "2026-12-20", startTime: "19:00", albumId: null };
    api.list.mockResolvedValue({ items: [], total: 0, page: 1, limit: 24 });
    api.sources.mockResolvedValue([culto]);
    api.create.mockRejectedValue(httpError(409, { code: "ALBUM_EXISTS", message: "Este culto já tem álbum.", album: { id: "a1" } }));
    renderMediaRoutesAt("/fotos");
    fireEvent.click((await screen.findAllByRole("button", { name: "Novo álbum" }))[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Criar" }));
    expect(await screen.findByRole("heading", { name: "Culto de domingo" })).toBeInTheDocument();
  });
});
