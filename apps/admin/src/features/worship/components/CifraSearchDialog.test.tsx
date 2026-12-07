import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AxiosError } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ searchCifras: vi.fn(), parseCifraText: vi.fn() }));
vi.mock("../api/worship-api", () => api);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { CifraSearchDialog } from "./CifraSearchDialog";

function renderDialog(onPick = vi.fn()) {
  render(<CifraSearchDialog open onOpenChange={vi.fn()} initialQuery="Gratidão" onPick={onPick} />);
  return onPick;
}

describe("CifraSearchDialog", () => {
  beforeEach(() => {
    api.searchCifras.mockReset();
    api.parseCifraText.mockReset();
  });

  it("busca com o nome inicial e lista resultados com link para o Cifra Club em nova aba", async () => {
    api.searchCifras.mockResolvedValue([
      { title: "Gratidão", artist: "Felipe Rodrigues", url: "https://www.cifraclub.com.br/felipe/gratidao/" },
    ]);
    renderDialog();
    expect(screen.getByDisplayValue("Gratidão")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Buscar" }));

    const link = await screen.findByRole("link", { name: /Abrir no Cifra Club/ });
    expect(api.searchCifras).toHaveBeenCalledWith("Gratidão");
    expect(link.getAttribute("href")).toBe("https://www.cifraclub.com.br/felipe/gratidao/");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByText("Felipe Rodrigues")).toBeTruthy();
  });

  it("colar texto e usar chama parseCifraText e onPick com rawLyrics", async () => {
    api.parseCifraText.mockResolvedValue({ rawLyrics: "[Refrão]\nGratidão" });
    const onPick = renderDialog();
    fireEvent.change(screen.getByLabelText("Cole aqui a cifra copiada da página"), { target: { value: "G D\nGratidão" } });
    fireEvent.click(screen.getByRole("button", { name: "Usar esta cifra" }));

    await waitFor(() => expect(onPick).toHaveBeenCalledWith("[Refrão]\nGratidão"));
    expect(api.parseCifraText).toHaveBeenCalledWith("G D\nGratidão");
  });

  it("botão Usar desabilitado com campo vazio", () => {
    renderDialog();
    expect((screen.getByRole("button", { name: "Usar esta cifra" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("mostra erro da API no diálogo", async () => {
    const err = new AxiosError("x");
    err.response = { data: { message: "Não encontrei letra nesse texto. Copie a cifra inteira da página." }, status: 400 } as never;
    api.parseCifraText.mockRejectedValue(err);
    const onPick = renderDialog();
    fireEvent.change(screen.getByLabelText("Cole aqui a cifra copiada da página"), { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Usar esta cifra" }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Não encontrei letra nesse texto");
    expect(onPick).not.toHaveBeenCalled();
  });

  it("preenche a busca com o nome digitado depois que o componente foi montado fechado", () => {
    const { rerender } = render(<CifraSearchDialog open={false} onOpenChange={vi.fn()} initialQuery="" onPick={vi.fn()} />);
    rerender(<CifraSearchDialog open onOpenChange={vi.fn()} initialQuery="Ressuscita-me" onPick={vi.fn()} />);
    expect(screen.getByDisplayValue("Ressuscita-me")).toBeTruthy();
  });

  it("não mostra link de resultado fora do Cifra Club", async () => {
    api.searchCifras.mockResolvedValue([
      { title: "Ruim", artist: "X", url: "https://evil.example/x" },
      { title: "Boa", artist: "Y", url: "https://cifraclub.com.br/y/boa/" },
    ]);
    renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Buscar" }));
    await screen.findByText("Boa");
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });
});
