import { useEffect, useState } from "react";

const QUERY = "(min-width: 1280px)";

/** Tela larga o bastante para o editor de ações ficar ao lado da lista de momentos. */
export function useWideScreen(): boolean {
  const [wide, setWide] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(QUERY).matches);
  useEffect(() => {
    const mql = window.matchMedia?.(QUERY);
    if (!mql) return;
    const onChange = () => setWide(mql.matches);
    onChange();
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return wide;
}
