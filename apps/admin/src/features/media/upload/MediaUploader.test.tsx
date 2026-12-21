import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { MediaUploadItem } from "./upload-client";
import { MediaUploader } from "./MediaUploader";
import { useMediaUpload } from "./useMediaUpload";

vi.mock("./useMediaUpload", () => ({ useMediaUpload: vi.fn() }));

const BASE = "/admin/tenants/me/media";

function item(over: Partial<MediaUploadItem>): MediaUploadItem {
  return { localId: "l1", name: "foto.jpg", sizeBytes: 1024, state: "queued", progress: 0, assetId: null, thumbUrl: null, error: null, ...over };
}

function mockHook(items: MediaUploadItem[], online = true) {
  const add = vi.fn();
  vi.mocked(useMediaUpload).mockReturnValue({
    items,
    add,
    cancel: vi.fn(),
    retry: vi.fn(),
    clearFinished: vi.fn(),
    online,
    busy: items.length > 0,
  });
  return add;
}

const renderUploader = () =>
  render(
    <TooltipProvider>
      <MediaUploader baseUrl={BASE} />
    </TooltipProvider>,
  );

describe("MediaUploader", () => {
  beforeEach(() => vi.mocked(useMediaUpload).mockReset());

  it("mostra a situação de cada arquivo, com o motivo da falha", () => {
    mockHook([
      item({ localId: "l1", name: "a.jpg", state: "processing", progress: 100, assetId: "as1" }),
      item({ localId: "l2", name: "b.jpg", state: "done", progress: 100, assetId: "as2" }),
      item({ localId: "l3", name: "c.jpg", state: "failed", error: "Arquivo não é do tipo informado." }),
    ]);
    renderUploader();
    expect(screen.getByText("Processando")).toBeInTheDocument();
    expect(screen.getByText("Pronto")).toBeInTheDocument();
    expect(screen.getByText("Falhou")).toBeInTheDocument();
    expect(screen.getByText("Arquivo não é do tipo informado.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
  });

  it("soltar dois arquivos na área chama add com os dois", () => {
    const add = mockHook([]);
    renderUploader();
    const a = new File(["a"], "a.jpg", { type: "image/jpeg" });
    const b = new File(["b"], "b.png", { type: "image/png" });
    fireEvent.drop(screen.getByRole("region", { name: "Soltar arquivos" }), { dataTransfer: { files: [a, b], types: ["Files"] } });
    expect(add).toHaveBeenCalledWith([a, b]);
  });

  it("sem conexão mostra o aviso", () => {
    mockHook([item({ state: "paused" })], false);
    renderUploader();
    expect(screen.getByText("Sem conexão. O envio continua quando a rede voltar.")).toBeInTheDocument();
    expect(screen.getByText("Pausado")).toBeInTheDocument();
  });

  it("com envio em curso avisa ao sair da página e conta a quem usa; ao terminar, solta", () => {
    const leaving = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    const onBusyChange = vi.fn();
    const ui = () => (
      <TooltipProvider>
        <MediaUploader baseUrl={BASE} onBusyChange={onBusyChange} />
      </TooltipProvider>
    );
    mockHook([item({ state: "uploading", progress: 40 })]);
    const { rerender } = render(ui());
    expect(leaving()).toBe(true);
    expect(onBusyChange).toHaveBeenLastCalledWith(true);

    mockHook([]);
    rerender(ui());
    expect(leaving()).toBe(false);
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
  });
});
