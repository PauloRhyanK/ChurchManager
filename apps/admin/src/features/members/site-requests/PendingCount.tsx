import { useQuery } from "@tanstack/react-query";
import { siteRequestKeys, siteRequestsApi } from "./api";

export function useSiteRequestsSummary() {
  return useQuery({ queryKey: siteRequestKeys.summary, queryFn: siteRequestsApi.summary, staleTime: 60_000, retry: false }).data;
}

export function CountPill({ count }: { count: number | undefined }) {
  if (!count) return null;
  return (
    <span className="ml-auto rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold leading-none text-primary-foreground">
      {count > 99 ? "99+" : count}
      <span className="sr-only"> pendentes</span>
    </span>
  );
}

/** Número de pedidos pendentes, ao lado do item no menu. */
export function PendingCount() {
  const s = useSiteRequestsSummary();
  return <CountPill count={s && s.pendingLinks + s.pendingChanges} />;
}
