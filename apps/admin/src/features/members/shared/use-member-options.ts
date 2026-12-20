import { useQuery } from "@tanstack/react-query";
import { membersApi, type MemberOptions } from "./members-api";

const EMPTY: MemberOptions = { branches: [], ministries: [], titles: [] };

/** Filiais, ministérios e cargos ativos para os seletores. */
export function useMemberOptions() {
  const q = useQuery({ queryKey: ["members", "options"], queryFn: membersApi.options, staleTime: 60_000 });
  return q.data ?? EMPTY;
}
