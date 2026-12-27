import { useQuery } from "@tanstack/react-query";
import { fetchMinistries } from "@/features/church/api/church-api";
import { fetchEvents } from "@/features/events/api/tenant-events-api";
import type { FilterOption } from "@/components/kit";
import { retryUnlessClientError } from "../library/api";
import { mediaSettingsApi, mediaSettingsKeys } from "../settings/api";

/** Cada lista vem de um módulo com permissão própria: `null` = a pessoa não a alcança (403) ou ainda não chegou. */
export interface TaskOptions {
  team: FilterOption[] | null;
  ministries: FilterOption[] | null;
  events: FilterOption[] | null;
  pieceTypes: FilterOption[] | null;
}

const STALE_MS = 5 * 60 * 1000;
const common = { staleTime: STALE_MS, retry: retryUnlessClientError };

/** Nomes e listas dos filtros e formulários; a que falhar esconde só o filtro e o campo dela (D8). */
export function useTaskOptions(): TaskOptions {
  const team = useQuery({ queryKey: mediaSettingsKeys.team, queryFn: mediaSettingsApi.team, ...common });
  const pieceTypes = useQuery({ queryKey: mediaSettingsKeys.pieceTypes, queryFn: mediaSettingsApi.pieceTypes, ...common });
  const ministries = useQuery({ queryKey: ["media", "tasks-options", "ministries"], queryFn: fetchMinistries, ...common });
  const events = useQuery({ queryKey: ["media", "tasks-options", "events"], queryFn: fetchEvents, ...common });
  return {
    team: team.data?.map((m) => ({ value: m.id, label: m.name })) ?? null,
    pieceTypes: pieceTypes.data?.filter((t) => t.active).map((t) => ({ value: t.id, label: t.name })) ?? null,
    ministries: ministries.data?.map((m) => ({ value: m.id, label: m.name })) ?? null,
    events: events.data?.map((e) => ({ value: e.id, label: e.title })) ?? null,
  };
}
