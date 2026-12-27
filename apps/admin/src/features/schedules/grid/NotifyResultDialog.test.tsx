import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { NotifyResult } from "../shared/types";
import { NotifyResultDialog } from "./NotifyResultDialog";

const member = (name: string, hasEmail: boolean, emailed: boolean) => ({ memberId: name, name, phone: null, hasEmail, emailed, text: "Olá" });
const show = (members: ReturnType<typeof member>[]) =>
  render(
    <TooltipProvider>
      <NotifyResultDialog result={{ notified: members.length, autoConfirmed: false, members, panelUrl: "" } as NotifyResult} onClose={() => {}} />
    </TooltipProvider>,
  );

it("e-mail que falhou não aparece como avisado", () => {
  show([member("Ana", true, false), member("Beto", true, true)]);
  expect(screen.queryByText(/já foi avisado/)).toBeNull();
  expect(screen.getByText(/O e-mail falhou para 1 pessoa/)).toBeInTheDocument();
  expect(screen.getByText("Falha no e-mail")).toBeInTheDocument();
});

it("sem falha, só orienta a chamar quem não tem e-mail", () => {
  show([member("Ana", false, false), member("Beto", true, true)]);
  expect(screen.getByText(/já foi avisado/)).toBeInTheDocument();
  expect(screen.queryByText(/falhou/)).toBeNull();
});
