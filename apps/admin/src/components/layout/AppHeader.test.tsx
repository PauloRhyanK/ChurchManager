import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { AppHeader } from "./AppHeader";

const at = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <SidebarProvider>
        <AppHeader />
      </SidebarProvider>
    </MemoryRouter>,
  );
const id = "5c444de7-5547-4de4-8c21-09feee98e86a";

it("a trilha não mostra o código interno e não leva a página que não existe", () => {
  at(`/celulas/${id}/frequencia/nova`);
  expect(screen.queryByText(id)).toBeNull();
  expect(screen.getByRole("link", { name: "Detalhes" })).toHaveAttribute("href", `/celulas/${id}`);
  expect(screen.getByText("Frequência")).not.toHaveAttribute("href");
  expect(screen.getByText("Nova")).toBeInTheDocument();
});

it("a montagem da escala tem nome", () => {
  at("/escalas/montar");
  expect(screen.getByText("Montar escala")).toBeInTheDocument();
});

it("a página Pessoas das fotos do culto tem nome", () => {
  at("/midia/fotos/pessoas");
  expect(screen.getByText("Pessoas")).toBeInTheDocument();
});
