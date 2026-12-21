import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Settings } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PageShell } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { getApiErrorMessage } from "@/lib/api";
import { schedulesApi } from "../shared/api";
import { SCHEDULES_KEY } from "../shared/labels";
import type { MinistrySettingsRow, SettingsValues } from "../shared/types";

const KEY = [...SCHEDULES_KEY, "settings"];

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** Sim / Não / "Igreja" (herda). */
function Tri({ value, onChange, disabled }: { value: boolean | null; onChange: (v: boolean | null) => void; disabled?: boolean }) {
  return (
    <Select value={value === null ? "inherit" : value ? "yes" : "no"} onValueChange={(v) => onChange(v === "inherit" ? null : v === "yes")} disabled={disabled}>
      <SelectTrigger className="h-8 w-32" aria-label="Valor">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="inherit">Da igreja</SelectItem>
        <SelectItem value="yes">Sim</SelectItem>
        <SelectItem value="no">Não</SelectItem>
      </SelectContent>
    </Select>
  );
}

function MinistryCard({ row, canEdit }: { row: MinistrySettingsRow; canEdit: boolean }) {
  const qc = useQueryClient();
  const [v, setV] = useState(row);
  useEffect(() => setV(row), [row]);
  const save = useMutation({
    mutationFn: () =>
      schedulesApi.saveMinistrySettings(row.ministryId, {
        autoConfirm: v.autoConfirm,
        swapAllowed: v.swapAllowed,
        swapDeadlineDays: v.swapDeadlineDays,
        maxDaysPerWeek: v.maxDaysPerWeek,
        requireRoleValidation: v.requireRoleValidation,
        oneSchedulePerDay: v.oneSchedulePerDay,
        swapRequiresApproval: v.swapRequiresApproval,
      }),
    onSuccess: () => {
      toast.success(`${row.name} salvo.`);
      return qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  const num = (x: number | null, k: "swapDeadlineDays" | "maxDaysPerWeek") => (
    <Input
      type="number"
      className="h-8 w-32"
      min={0}
      max={60}
      placeholder="Da igreja"
      disabled={!canEdit}
      value={x ?? ""}
      aria-label={k}
      onChange={(e) => setV({ ...v, [k]: e.target.value === "" ? null : Number(e.target.value) })}
    />
  );
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{row.name}</CardTitle>
      </CardHeader>
      <CardContent className="divide-y">
        <Row title="Autoconfirmar ao notificar"><Tri value={v.autoConfirm} onChange={(x) => setV({ ...v, autoConfirm: x })} disabled={!canEdit} /></Row>
        <Row title="Permitir desistir/trocar"><Tri value={v.swapAllowed} onChange={(x) => setV({ ...v, swapAllowed: x })} disabled={!canEdit} /></Row>
        <Row title="Prazo para desistir (dias antes)">{num(v.swapDeadlineDays, "swapDeadlineDays")}</Row>
        <Row title="Troca precisa de aprovação"><Tri value={v.swapRequiresApproval} onChange={(x) => setV({ ...v, swapRequiresApproval: x })} disabled={!canEdit} /></Row>
        <Row title="Exigir função validada"><Tri value={v.requireRoleValidation} onChange={(x) => setV({ ...v, requireRoleValidation: x })} disabled={!canEdit} /></Row>
        <Row title="Uma escala por dia"><Tri value={v.oneSchedulePerDay} onChange={(x) => setV({ ...v, oneSchedulePerDay: x })} disabled={!canEdit} /></Row>
        {canEdit && (
          <div className="pt-3">
            <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}>
              {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Salvar
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function SchedulesSettingsPage() {
  const { can } = usePermissions();
  const canEdit = can("SCHEDULES", "EDIT");
  const qc = useQueryClient();
  const query = useQuery({ queryKey: KEY, queryFn: schedulesApi.settings });
  const [s, setS] = useState<SettingsValues | null>(null);
  useEffect(() => {
    if (query.data) setS(query.data.tenant);
  }, [query.data]);
  const save = useMutation({
    mutationFn: (v: SettingsValues) =>
      schedulesApi.saveSettings({
        autoConfirm: v.autoConfirm,
        swapAllowed: v.swapAllowed,
        swapDeadlineDays: v.swapDeadlineDays,
        maxDaysPerWeek: v.maxDaysPerWeek,
        blockOnWeeklyLimit: v.blockOnWeeklyLimit,
        requireRoleValidation: v.requireRoleValidation,
        oneSchedulePerDay: v.oneSchedulePerDay,
        notifyLeadersOnSwap: v.notifyLeadersOnSwap,
        swapRequiresApproval: v.swapRequiresApproval,
      }),
    onSuccess: () => {
      toast.success("Configurações salvas.");
      return qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  return (
    <PageShell title="Configurações das escalas" icon={Settings} description="Regras da igreja toda. Cada ministério pode ter a sua.">
      {!s ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Regras da igreja</CardTitle>
              <CardDescription>Valem para todos os ministérios que não definirem o próprio valor.</CardDescription>
            </CardHeader>
            <CardContent className="divide-y">
              <Row title="Autoconfirmar ao notificar" hint="O voluntário já fica confirmado.">
                <Switch checked={s.autoConfirm} onCheckedChange={(v) => setS({ ...s, autoConfirm: v })} disabled={!canEdit} aria-label="Autoconfirmar" />
              </Row>
              <Row title="Permitir desistir/trocar" hint="Quem confirmou pode avisar que não vai.">
                <Switch checked={s.swapAllowed} onCheckedChange={(v) => setS({ ...s, swapAllowed: v })} disabled={!canEdit} aria-label="Permitir desistir" />
              </Row>
              <Row title="Prazo para desistir" hint="Dias antes do evento.">
                <Input type="number" min={0} max={60} className="h-8 w-24" value={s.swapDeadlineDays} disabled={!canEdit} onChange={(e) => setS({ ...s, swapDeadlineDays: Number(e.target.value) || 0 })} aria-label="Prazo em dias" />
              </Row>
              <Row title="Limite de dias por semana" hint="Conta na saúde da escala e na geração automática.">
                <Input type="number" min={1} max={7} className="h-8 w-24" value={s.maxDaysPerWeek} disabled={!canEdit} onChange={(e) => setS({ ...s, maxDaysPerWeek: Math.min(7, Math.max(1, Number(e.target.value) || 1)) })} aria-label="Dias por semana" />
              </Row>
              <Row title="Bloquear notificação acima do limite" hint="Não deixa notificar quem passa do limite de dias por semana.">
                <Switch checked={s.blockOnWeeklyLimit} onCheckedChange={(v) => setS({ ...s, blockOnWeeklyLimit: v })} disabled={!canEdit} aria-label="Bloquear acima do limite" />
              </Row>
              <Row title="Exigir função validada" hint="Só escala quem teve a função validada.">
                <Switch checked={s.requireRoleValidation} onCheckedChange={(v) => setS({ ...s, requireRoleValidation: v })} disabled={!canEdit} aria-label="Exigir função validada" />
              </Row>
              <Row title="Uma escala por dia" hint="Avisa ao escalar alguém em dois eventos no mesmo dia.">
                <Switch checked={s.oneSchedulePerDay} onCheckedChange={(v) => setS({ ...s, oneSchedulePerDay: v })} disabled={!canEdit} aria-label="Uma escala por dia" />
              </Row>
              <Row title="Troca precisa da aprovação do líder" hint="O substituto aceita e o líder aprova antes de a vaga mudar de mãos.">
                <Switch checked={s.swapRequiresApproval} onCheckedChange={(v) => setS({ ...s, swapRequiresApproval: v })} disabled={!canEdit} aria-label="Troca precisa de aprovação" />
              </Row>
              <Row title="Avisar líderes nas trocas">
                <Switch checked={s.notifyLeadersOnSwap} onCheckedChange={(v) => setS({ ...s, notifyLeadersOnSwap: v })} disabled={!canEdit} aria-label="Avisar líderes" />
              </Row>
              {canEdit && (
                <div className="pt-3">
                  <Button onClick={() => save.mutate(s)} disabled={save.isPending}>
                    {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                    Salvar
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {!!query.data?.ministries.length && (
            <section className="space-y-3">
              <h2 className="text-sm font-medium">Por ministério</h2>
              <div className="grid gap-4 lg:grid-cols-2">
                {query.data.ministries.map((m) => (
                  <MinistryCard key={m.ministryId} row={m} canEdit={canEdit} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </PageShell>
  );
}
