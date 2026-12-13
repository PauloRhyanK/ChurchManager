import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { fetchSongs, type SongSummary } from "../api/worship-api";

/**
 * Músicas em que o texto digitado aparece na letra (e não no título).
 * Vem do servidor, com atraso de digitação; a busca por título continua local e instantânea.
 */
export function useLyricsMatches(text: string, enabled = true): SongSummary[] {
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  const active = enabled && debounced.length >= 3;
  const query = useQuery({
    queryKey: ["worship", "songs", "search", debounced],
    queryFn: () => fetchSongs({ q: debounced }),
    enabled: active,
    staleTime: 30_000,
  });
  if (!active || debounced !== text.trim()) return [];
  return (query.data?.items ?? []).filter((s) => s.matchedBy === "lyrics");
}
