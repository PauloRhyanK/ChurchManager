import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ImportSheet } from "./ImportSheet";

const api = vi.hoisted(() => ({ importOfx: vi.fn(), importCsv: vi.fn() }));
vi.mock("./api", async (original) => ({ ...(await original<object>()), reconciliationApi: api }));
vi.mock("../shared", () => ({
  useInvalidateLedger: () => async () => {},
  AccountSelect: ({ value, onChange }: { value: string; onChange: (id: string) => void }) => (
    <input aria-label="conta" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const client = new QueryClient();
const sheet = (accountId: string, open = true) => (
  <QueryClientProvider client={client}>
    <ImportSheet open={open} onOpenChange={() => {}} accountId={accountId} onImported={() => {}} />
  </QueryClientProvider>
);
const account = () => (screen.getByLabelText("conta") as HTMLInputElement).value;

beforeEach(() => api.importOfx.mockReset().mockResolvedValue({ created: 1, duplicates: 0 }));

describe("Importar extrato: conta de destino", () => {
  it("segue a conta escolhida na página, mesmo quando ela muda depois", async () => {
    const { rerender } = render(sheet("", false));
    rerender(sheet("banco-a"));
    expect(account()).toBe("banco-a");
    rerender(sheet("banco-b"));
    fireEvent.change(screen.getByLabelText("Arquivo do extrato"), { target: { files: [new File(["x"], "e.ofx")] } });
    fireEvent.click(await screen.findByText("Importar"));
    await waitFor(() => expect(api.importOfx).toHaveBeenCalledWith("banco-b", expect.any(File)));
  });

  it("trocar a conta na janela vale só para aquela importação", () => {
    const { rerender } = render(sheet("banco-a"));
    fireEvent.change(screen.getByLabelText("conta"), { target: { value: "banco-c" } });
    expect(account()).toBe("banco-c");
    fireEvent.click(screen.getByText("Cancelar"));
    rerender(sheet("banco-a"));
    expect(account()).toBe("banco-a");
  });
});
