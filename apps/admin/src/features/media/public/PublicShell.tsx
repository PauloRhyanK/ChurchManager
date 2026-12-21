import { useEffect, type ReactNode } from "react";

/** Metas que mantêm as páginas públicas fora dos buscadores e sem vazar o endereço (token no caminho). */
const HEAD_METAS: [name: string, content: string][] = [
  ["robots", "noindex, nofollow"],
  ["referrer", "no-referrer"],
];

/** Coluna estreita para o celular, com nome e logo da igreja; sem a casca do painel. */
export function PublicShell({
  church,
  children,
}: {
  church?: { name: string; logoUrl: string | null };
  children: ReactNode;
}) {
  useEffect(() => {
    const added = HEAD_METAS.map(([name, content]) => {
      const meta = document.createElement("meta");
      meta.name = name;
      meta.content = content;
      document.head.appendChild(meta);
      return meta;
    });
    return () => added.forEach((meta) => meta.remove());
  }, []);

  return (
    <div className="min-h-screen bg-muted/30">
      <main className="mx-auto w-full max-w-xl space-y-5 px-4 py-6">
        <header className="flex items-center gap-3">
          {church?.logoUrl && <img src={church.logoUrl} alt="" className="h-10 w-10 rounded-lg object-cover" />}
          {church && <p className="text-lg font-semibold">{church.name}</p>}
        </header>
        {children}
      </main>
    </div>
  );
}
