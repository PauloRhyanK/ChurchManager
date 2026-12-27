import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { CollectionNode } from "./types";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({
  api: { get, post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  getApiErrorMessage: () => "erro",
  getApiFieldErrors: () => ({}),
}));

import { CollectionTree } from "./CollectionTree";

const NODES: CollectionNode[] = [
  { id: "c-marca", parentId: null, type: "BRAND", name: "Marca", sortOrder: 0, assetCount: 0, coverUrl: null },
  { id: "c-eventos", parentId: null, type: "MANUAL", name: "Eventos", sortOrder: 0, assetCount: 2, coverUrl: null },
];

function renderTree() {
  get.mockResolvedValue({ data: NODES });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <CollectionTree includeChildren onSelect={vi.fn()} onIncludeChildrenChange={vi.fn()} canManage />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("CollectionTree", () => {
  // O formulário aberto pelo menu herdava a trava de cliques do menu (`pointer-events: none` no body)
  // e a devolvia ao fechar: a página parava. O menu não trava a página; só o formulário trava, e solta.
  it("o menu da coleção não trava a página e fechar o formulário devolve os cliques", async () => {
    renderTree();
    await screen.findByText("Eventos");
    fireEvent.keyDown(screen.getAllByRole("button", { name: "Ações da coleção" })[1], { key: "Enter" });
    expect(await screen.findByRole("menuitem", { name: "Renomear" })).toBeInTheDocument();
    expect(document.body.style.pointerEvents).not.toBe("none");

    fireEvent.click(screen.getByRole("menuitem", { name: "Renomear" }));
    expect(await screen.findByText("Renomear coleção")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByText("Renomear coleção")).toBeNull());
    expect(document.body.style.pointerEvents).not.toBe("none");
  });
});
