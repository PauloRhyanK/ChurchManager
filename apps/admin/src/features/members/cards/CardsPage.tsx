import { useQuery } from "@tanstack/react-query";
import { IdCard, ImagePlus, Printer } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useMemo, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { EmptyState, IconButton, PageShell } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toDateInputValue } from "@/lib/format";
import { reportsApi } from "../reports/reports-api";
import { useMemberOptions } from "../shared/use-member-options";
import { CardView } from "./CardView";

const LOGO_KEY = "members.cards.logo";

/** `/pessoas/carteirinhas`: cartões de membro com QR Code, em folha A4 (`?ids=a,b` ou filtro por situação/filial). */
export default function CardsPage() {
  const [params] = useSearchParams();
  const ids = params.get("ids") ?? "";
  const options = useMemberOptions();
  const [status, setStatus] = useState("MEMBER");
  const [branchId, setBranchId] = useState("");
  const [validUntil, setValidUntil] = useState(toDateInputValue(new Date(new Date().getFullYear(), 11, 31)));
  const [logo, setLogo] = useState<string | null>(() => localStorage.getItem(LOGO_KEY));
  const [qrs, setQrs] = useState<Record<string, string>>({});
  const logoInput = useRef<HTMLInputElement>(null);

  const q = useQuery({
    queryKey: ["members", "cards", ids, status, branchId],
    queryFn: () => reportsApi.cards(ids ? { ids } : { status, branchId: branchId || undefined }),
  });
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const church = q.data?.church.name ?? "";

  useEffect(() => {
    let alive = true;
    void Promise.all(items.map(async (m) => [m.id, await QRCode.toDataURL(m.id, { margin: 0, width: 240 })] as const)).then((e) => {
      if (alive) setQrs(Object.fromEntries(e));
    });
    return () => {
      alive = false;
    };
  }, [items]);

  function pickLogo(file: File | undefined) {
    if (!file) return;
    if (file.size > 400_000) return void toast.error("Logo grande demais: use até 400 KB.");
    const r = new FileReader();
    r.onload = () => {
      const url = String(r.result);
      localStorage.setItem(LOGO_KEY, url);
      setLogo(url);
    };
    r.readAsDataURL(file);
  }

  function print() {
    const body = items
      .map((m) => renderToStaticMarkup(<CardView member={m} church={church} logo={logo} validUntil={validUntil} qr={qrs[m.id]} />))
      .join("");
    const win = window.open("", "_blank");
    if (!win) return void toast.error("O navegador bloqueou a janela de impressão.");
    win.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Carteirinhas</title>
<style>@page{size:A4;margin:10mm}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}body{margin:0}
.grid{display:grid;grid-template-columns:repeat(2,85.6mm);gap:4mm 6mm;justify-content:center}</style></head>
<body><div class="grid">${body}</div>
<script>window.onload=function(){setTimeout(function(){window.print()},400)}</script></body></html>`);
    win.document.close();
  }

  return (
    <PageShell
      title="Carteirinhas"
      description="Cartões de membro com QR Code, 10 por folha A4."
      icon={IdCard}
      back={{ to: "/pessoas", label: "Pessoas" }}
      actions={
        <span className="inline-flex gap-1">
          <input ref={logoInput} type="file" accept="image/*" className="hidden" onChange={(e) => pickLogo(e.target.files?.[0])} />
          <IconButton icon={ImagePlus} label="Escolher logo da igreja" onClick={() => logoInput.current?.click()} />
          <IconButton icon={Printer} label="Imprimir folha A4" disabled={!items.length} onClick={print} />
        </span>
      }
    >
      <div className="flex flex-wrap items-end gap-3">
        {!ids && (
          <>
            <label className="text-xs text-muted-foreground">
              Situação
              <select className="mt-1 block h-10 rounded-md border bg-background px-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="MEMBER">Membros</option>
                <option value="ATTENDEE">Congregados</option>
                <option value="VISITOR">Visitantes</option>
                <option value="INACTIVE">Inativos</option>
              </select>
            </label>
            <label className="text-xs text-muted-foreground">
              Filial
              <select className="mt-1 block h-10 rounded-md border bg-background px-2 text-sm" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                <option value="">Todas</option>
                {options.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
          </>
        )}
        <label className="text-xs text-muted-foreground">
          Válida até
          <Input type="date" className="mt-1 w-44" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
        </label>
      </div>
      {q.isLoading ? (
        <p className="text-sm text-muted-foreground">Carregando…</p>
      ) : !items.length ? (
        <EmptyState icon={IdCard} title="Nenhuma pessoa para imprimir" description="Mude o filtro ou escolha pessoas na lista." />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{items.length} carteirinhas{items.length >= 300 ? " (limite de 300 por vez)" : ""}.</p>
          <div className="flex flex-wrap gap-4">
            {items.map((m) => (
              <div key={m.id} className="max-w-full overflow-x-auto"><CardView member={m} church={church} logo={logo} validUntil={validUntil} qr={qrs[m.id]} /></div>
            ))}
          </div>
          <Button className="gap-2 sm:hidden" onClick={print}><Printer className="h-4 w-4" aria-hidden="true" /> Imprimir</Button>
        </>
      )}
    </PageShell>
  );
}
