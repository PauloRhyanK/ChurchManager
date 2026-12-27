import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/kit";

/**
 * Sair do álbum para o envio. Fechar a aba e os links do painel perguntam antes; o "voltar" do
 * navegador não dá para segurar, então quem sai por ele é avisado do que ficou para trás.
 */
export function LeaveGuard({ uploading, saving }: { uploading: boolean; saving: boolean }) {
  const navigate = useNavigate();
  const [target, setTarget] = useState<string | null>(null);
  const active = useRef(uploading);
  useEffect(() => {
    active.current = uploading;
  }, [uploading]);
  useEffect(
    () => () => {
      if (active.current) toast.warning("O envio parou. Abra o álbum e solte a pasta de novo: só as que faltam são enviadas.");
    },
    [],
  );

  const busy = uploading || saving;
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  useEffect(() => {
    if (!uploading) return;
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.target === "_blank" || link.origin !== window.location.origin || link.pathname === window.location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      setTarget(`${link.pathname}${link.search}${link.hash}`);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [uploading]);

  return (
    <ConfirmDialog
      open={target !== null}
      onOpenChange={(open) => !open && setTarget(null)}
      title="Sair e parar o envio?"
      description="Ainda há fotos sendo enviadas. As que faltam não entram no álbum."
      confirmLabel="Sair e parar o envio"
      cancelLabel="Ficar"
      destructive
      onConfirm={() => target && navigate(target)}
    />
  );
}
