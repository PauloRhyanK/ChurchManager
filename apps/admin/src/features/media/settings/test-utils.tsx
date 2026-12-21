import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { AxiosError, type AxiosResponse } from "axios";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import MediaRoutes from "../routes";

const ROUTER_FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };

/** Monta `MediaRoutes` em `/midia/*` na rota `/midia{path}`. */
export function renderMediaRoutesAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[`/midia${path}`]} future={ROUTER_FUTURE}>
        <Routes>
          <Route path="/midia/*" element={<MediaRoutes />} />
          {/* O redirecionamento do `PermissionRoute` cai aqui. */}
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

export function httpError(status: number, data?: unknown) {
  return new AxiosError("Request failed", "ERR_BAD_REQUEST", undefined, undefined, {
    status,
    data,
  } as AxiosResponse);
}
