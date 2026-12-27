import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RemittanceTab } from "./RemittanceTab";

const api = vi.hoisted(() => ({ remittanceConfig: vi.fn(), remittanceReport: vi.fn(), generateRemittance: vi.fn() }));
vi.mock("../budget/api", async (original) => ({ ...(await original<object>()), budgetApi: api }));
vi.mock("../shared", () => ({
  LEDGER_KEY: ["ledger"],
  useInvalidateLedger: () => async () => {},
  useLedgerLookups: () => ({
    data: { categories: [], accounts: [{ id: "caixa", name: "Caixa do templo", isDefault: false }, { id: "banco", name: "Banco Exemplo", isDefault: false }] },
  }),
  AccountSelect: ({ value, onChange }: { value: string; onChange: (id: string) => void }) => (
    <input aria-label="conta" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const total = { branchId: null, branchName: "Total da igreja", baseCents: 1000, dueCents: 100, paidCents: 0, openCents: 0, balanceCents: 100, generated: null };

beforeEach(() => {
  api.remittanceConfig.mockResolvedValue({ percentBps: 1000, categoryIds: [], isDefault: true });
  api.remittanceReport.mockResolvedValue({ configured: true, percentBps: 1000, hasBranches: false, hasCategory: true, rows: [], total });
  api.generateRemittance.mockReset().mockResolvedValue({ created: true });
});

async function openDialog() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <RemittanceTab />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByText("Gerar a pagar")).toBeEnabled());
}

it("sem conta padrão, mostra a conta que será usada e diz o nome dela antes de gerar", async () => {
  await openDialog();
  expect(screen.getByLabelText("conta")).toHaveValue("caixa");
  fireEvent.click(screen.getByText("Gerar a pagar"));
  expect(await screen.findByText(/Caixa do templo/)).toBeInTheDocument();
  fireEvent.click(screen.getByText("Gerar"));
  await waitFor(() => expect(api.generateRemittance).toHaveBeenCalledWith(expect.objectContaining({ accountId: "caixa" })));
});

it("vale a conta escolhida", async () => {
  await openDialog();
  fireEvent.change(screen.getByLabelText("conta"), { target: { value: "banco" } });
  fireEvent.click(screen.getByText("Gerar a pagar"));
  expect(await screen.findByText(/Banco Exemplo/)).toBeInTheDocument();
  fireEvent.click(screen.getByText("Gerar"));
  await waitFor(() => expect(api.generateRemittance).toHaveBeenCalledWith(expect.objectContaining({ accountId: "banco" })));
});
