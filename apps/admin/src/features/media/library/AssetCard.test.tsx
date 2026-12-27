import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { MediaAsset } from "../types";
import { AssetCard } from "./AssetCard";

const ASSET = {
  id: "a1",
  kind: "PHOTO",
  status: "ACTIVE",
  usage: "RESTRICTED",
  title: "Foto de teste",
  durationSeconds: null,
  urls: { thumb: "https://t", web: null },
} as MediaAsset;

describe("AssetCard", () => {
  it("restrito: miniatura com cadeado para todos; os demais, sem cadeado", () => {
    const { rerender } = render(
      <TooltipProvider>
        <AssetCard asset={ASSET} selected={false} onToggle={vi.fn()} restricted />
      </TooltipProvider>,
    );
    expect(screen.getByRole("img", { name: "Foto de teste" })).toHaveAttribute("src", "https://t");
    expect(screen.getByRole("img", { name: "Restrito à coordenação" })).toBeInTheDocument();

    rerender(
      <TooltipProvider>
        <AssetCard asset={{ ...ASSET, usage: "INTERNAL" }} selected={false} onToggle={vi.fn()} restricted={false} />
      </TooltipProvider>,
    );
    expect(screen.queryByRole("img", { name: "Restrito à coordenação" })).toBeNull();
  });
});
