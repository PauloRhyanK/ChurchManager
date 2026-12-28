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
  remove: vi.fn(),
}));

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));
const queue = vi.hoisted(() => ({ items: [] as object[], busy: false }));
vi.mock("../upload/useMediaUpload", () => ({
  useMediaUpload: () => ({ ...queue, add: vi.fn(), cancel: vi.fn(), retry: vi.fn(), clearFinished: vi.fn(), online: true }),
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
  recognition: null,
  freeRelease: false,
  offer: null,
  createdBy: null,
  createdAt: "2026-12-20T12:00:00.000Z",
  permissions: { canUpload: false, canCurate: true, canExclude: true, canDeletePhotos: true, canSettleRemovals: false, canPublish: false, canClose: true },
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
  queue.busy = false;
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

  it("espera os destaques ainda na fila antes de concluir ou encerrar, e refaz a conta", async () => {
    let release = () => {};
    api.batch.mockImplementation(() => new Promise((ok) => (release = () => ok({ updated: 1 }))));
    renderMediaRoutesAt("/fotos/a1?aba=curadoria");
    fireEvent.click(await screen.findByRole("checkbox", { name: "Selecionar Foto p1" }));
    fireEvent.click(screen.getByRole("button", { name: "Destaque" }));
    fireEvent.click(screen.getByRole("button", { name: "Concluir curadoria" }));
    fireEvent.click(screen.getByRole("button", { name: "Encerrar álbum" }));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(api.transition).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    api.transition.mockReturnValue(new Promise(() => {}));
    api.get.mockResolvedValue(album({ counts: { ...album().counts, highlights: 25 } }));
    await act(async () => release());
    await waitFor(() => expect(api.transition).toHaveBeenCalledWith("a1", "finish-curation"));
  });

  it("destaque recusado interrompe o encerramento", async () => {
    let refuse = () => {};
    api.batch.mockImplementation(() => new Promise((_, no) => (refuse = () => no(httpError(409, { message: "Não." })))));
    renderMediaRoutesAt("/fotos/a1?aba=curadoria");
    fireEvent.click(await screen.findByRole("checkbox", { name: "Selecionar Foto p1" }));
    fireEvent.click(screen.getByRole("button", { name: "Destaque" }));
    fireEvent.click(screen.getByRole("button", { name: "Encerrar álbum" }));
    await waitFor(() => expect(api.batch).toHaveBeenCalled());
    await act(async () => refuse());
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("quem não é da coordenação não vê o botão", async () => {
    perms.modules = { MEDIA_PHOTOS: "EDIT" };
    api.get.mockResolvedValue(album({ permissions: { canUpload: false, canCurate: true, canExclude: true, canDeletePhotos: true, canSettleRemovals: false, canPublish: false, canClose: false } }));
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

describe("situação do álbum", () => {
  it("em curadoria com foto processando, continua se atualizando", async () => {
    api.get.mockResolvedValue(album({ counts: { ...album().counts, processing: 37 } }));
    renderMediaRoutesAt("/fotos/a1");
    await screen.findByText(/37 processando/);
    api.get.mockResolvedValue(album());
    await waitFor(() => expect(screen.queryByText(/processando/)).toBeNull(), { timeout: 5000 });
  }, 10_000);

  it("sair da página com envio em curso pergunta antes", async () => {
    queue.busy = true;
    api.list.mockResolvedValue({ items: [], total: 0, page: 1, limit: 24 });
    renderMediaRoutesAt("/fotos/a1");
    fireEvent.click(await screen.findByRole("link", { name: "Fotos do culto" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(api.list).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Sair e parar o envio" }));
    await waitFor(() => expect(api.list).toHaveBeenCalled());
  });

  it("álbum vazio pode ser apagado; com foto, não", async () => {
    const open = { status: "OPEN", permissions: { canUpload: true, canCurate: true, canExclude: true, canDeletePhotos: true, canSettleRemovals: false, canPublish: false, canClose: false } } as const;
    api.get.mockResolvedValue(album({ ...open, counts: { ...album().counts, photos: 0, highlights: 0 } }));
    api.remove.mockResolvedValue(undefined);
    api.list.mockResolvedValue({ items: [], total: 0, page: 1, limit: 24 });
    const view = renderMediaRoutesAt("/fotos/a1");
    fireEvent.click(await screen.findByRole("button", { name: "Apagar álbum" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Apagar" }));
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    expect(api.remove).toHaveBeenCalledWith("a1");
    view.unmount();
    api.get.mockResolvedValue(album(open));
    renderMediaRoutesAt("/fotos/a1");
    await screen.findByRole("button", { name: "Fechar envio" });
    expect(screen.queryByRole("button", { name: "Apagar álbum" })).toBeNull();
  });
});

describe("curadoria", () => {
  it("página que chega depois do destaque não apaga a estrela", async () => {
    let arrive = () => {};
    api.photos.mockImplementation((_a: string, { page = 1 }: { page?: number }) =>
      page === 1
        ? Promise.resolve({ items: [photo("p1"), photo("p2")], total: 3, page: 1, limit: 2 })
        : new Promise((ok) => (arrive = () => ok({ items: [photo("p3")], total: 3, page: 2, limit: 2 }))),
    );
    renderMediaRoutesAt("/fotos/a1?aba=curadoria");
    await screen.findByRole("checkbox", { name: "Selecionar Foto p1" });
    fireEvent.click(screen.getByRole("button", { name: "Carregar mais" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar Foto p1" }));
    fireEvent.click(screen.getByRole("button", { name: "Destaque" }));
    expect(await screen.findByRole("img", { name: "Destaque" })).toBeInTheDocument();
    await waitFor(() => expect(api.batch).toHaveBeenCalled());
    await act(async () => arrive());
    await screen.findByRole("checkbox", { name: "Selecionar Foto p3" });
    expect(screen.getByRole("img", { name: "Destaque" })).toBeInTheDocument();
  });

  it("o Desfazer de um aviso desfaz a ação daquele aviso", async () => {
    renderMediaRoutesAt("/fotos/a1?aba=curadoria");
    for (const id of ["p1", "p2"]) {
      fireEvent.click(await screen.findByRole("checkbox", { name: `Selecionar Foto ${id}` }));
      fireEvent.click(screen.getByRole("button", { name: "Destaque" }));
      await waitFor(() => expect(api.batch).toHaveBeenLastCalledWith("a1", [id], "HIGHLIGHT", undefined));
    }
    await waitFor(() => expect(toasts.success).toHaveBeenCalledTimes(2));
    act(() => toasts.success.mock.calls[0][1].action.onClick());
    await waitFor(() => expect(api.batch).toHaveBeenLastCalledWith("a1", ["p1"], "UNHIGHLIGHT", undefined));
  });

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
    // Com 3 por página e 4 na oferta: tirar uma da primeira puxa a 4ª para ela.
    const all = Array.from({ length: 4 }, (_, i) => photo(`f${i}`));
    const out = new Set<string>();
    api.photos.mockImplementation(async (_id: string, { page = 1 }: { page?: number }) => {
      const offered = all.filter((p) => !out.has(p.id));
      return { items: offered.slice((page - 1) * 3, page * 3), total: offered.length, page, limit: 3 };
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
    expect(await screen.findByRole("checkbox", { name: "Selecionar Foto f3", hidden: true })).toBeInTheDocument();
  });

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
