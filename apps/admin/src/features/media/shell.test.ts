import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSION_MODULES } from "@/features/access/permissions";
import { useMediaAccess } from "./access";
import { mediaPublicBase } from "./api";
import { mediaNav } from "./nav";

const perms = vi.hoisted(() => ({ modules: {} as Record<string, "VIEW" | "EDIT" | null> }));

vi.mock("@/features/access/hooks/use-permissions", () => ({
  usePermissions: () => ({
    can: (module: string, level: string) => {
      const granted = perms.modules[module] ?? null;
      return granted === "EDIT" || (granted === "VIEW" && level === "VIEW");
    },
  }),
}));

beforeEach(() => {
  perms.modules = {};
});

describe("módulo Mídia — casca", () => {
  it("o menu aparece com qualquer um dos três módulos e guarda os itens de coordenação e de fotos", () => {
    expect(mediaNav.modules).toEqual(["MEDIA", "MEDIA_ADMIN", "MEDIA_PHOTOS"]);
    expect(mediaNav.children?.map((c) => [c.title, c.url, c.modules?.[0]])).toEqual([
      ["Visão geral", "/midia", undefined], ["Pedidos", "/midia/pedidos", "MEDIA_ADMIN"], ["Demandas", "/midia/demandas", undefined],
      ["Acervo", "/midia/acervo", undefined], ["Fotos do culto", "/midia/fotos", "MEDIA_PHOTOS"], ["Configurações", "/midia/configuracoes", "MEDIA_ADMIN"],
    ]);
  });

  it("useMediaAccess espelha o mediaAccess da API", () => {
    perms.modules = { MEDIA: "EDIT", MEDIA_PHOTOS: "VIEW" };
    expect(renderHook(() => useMediaAccess()).result.current).toEqual({ canView: true, isTeam: true, isAdmin: false, isPhotos: false });
  });

  it("os três módulos têm rótulo na tela de grupos; o prefixo público sai do slug", () => {
    const label = (m: string) => PERMISSION_MODULES.find((p) => p.module === m)?.label;
    expect(label("MEDIA")).toBe("Mídia — equipe");
    expect(label("MEDIA_ADMIN")).toBe("Mídia — coordenação");
    expect(label("MEDIA_PHOTOS")).toBe("Mídia — fotos do culto");
    expect(mediaPublicBase("igreja-exemplo")).toBe("/public/tenants/igreja-exemplo/media");
  });
});
