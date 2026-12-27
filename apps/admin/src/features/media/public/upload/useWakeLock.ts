import { useEffect } from "react";

/**
 * Mantém a tela acesa enquanto `active` (o celular que apaga a tela no meio interrompe o envio).
 * O navegador solta o pedido quando a aba some: ao voltar, pede de novo. Onde não existir, não faz nada.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let stopped = false;
    let lock: WakeLockSentinel | null = null;
    const request = async () => {
      if (stopped || document.visibilityState !== "visible") return;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (stopped) void next.release();
        else lock = next;
      } catch {
        // Bateria fraca ou recusa do navegador: o envio segue sem isso.
      }
    };
    void request();
    document.addEventListener("visibilitychange", request);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}
