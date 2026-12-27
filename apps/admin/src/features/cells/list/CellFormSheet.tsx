import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import { FormRow, SideSheetForm } from "@/components/kit";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { MemberSelect } from "@/features/members/shared";
import { SelectField } from "@/features/members/shared/SelectField";
import { cellsApi } from "../shared/cells-api";
import {
  FREQUENCY_OPTIONS,
  KIND_OPTIONS,
  WEEKDAY_OPTIONS,
  cellKeys,
  type CellDetail,
  type CellFrequency,
  type CellKind,
} from "../shared/types";

const schema = z.object({
  name: z.string().trim().min(2, "Informe o nome da célula."),
  kind: z.string(),
  weekday: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  frequency: z.string(),
  nodeId: z.string(),
  branchId: z.string(),
  leaderId: z.string(),
  street: z.string(),
  streetNumber: z.string(),
  district: z.string(),
  city: z.string(),
  latitude: z.string().refine((v) => v === "" || (!Number.isNaN(Number(v.replace(",", "."))) && Math.abs(Number(v.replace(",", "."))) <= 90), "Latitude inválida."),
  longitude: z.string().refine((v) => v === "" || (!Number.isNaN(Number(v.replace(",", "."))) && Math.abs(Number(v.replace(",", "."))) <= 180), "Longitude inválida."),
  isOnline: z.boolean(),
  onlineUrl: z.string(),
  isPublic: z.boolean(),
  description: z.string(),
});
type Values = z.infer<typeof schema>;

const emptyToNull = (v: string) => (v.trim() === "" ? null : v.trim());

export interface CellFormSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Sem `cell`, cria. */
  cell?: CellDetail;
  /** Quem não coordena não muda rede/supervisão nem filial. */
  canManage?: boolean;
}

/** Criar ou editar a célula (dados gerais, horário, endereço). */
export function CellFormSheet({ open, onOpenChange, cell, canManage = true }: CellFormSheetProps) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const options = useQuery({ queryKey: cellKeys.options, queryFn: cellsApi.options, enabled: open, staleTime: 60_000 });
  const leaders = cell?.leaders.filter((l) => l.role === "LEADER") ?? [];
  const defaults: Values = {
    name: cell?.name ?? "",
    kind: cell?.kind ?? "MIXED",
    weekday: cell?.weekday != null ? String(cell.weekday) : "",
    startsAt: cell?.startsAt ?? "",
    endsAt: cell?.endsAt ?? "",
    frequency: cell?.frequency ?? "WEEKLY",
    nodeId: cell?.nodeId ?? "",
    branchId: cell?.branchId ?? "",
    leaderId: leaders[0]?.memberId ?? "",
    street: cell?.street ?? "",
    streetNumber: cell?.streetNumber ?? "",
    district: cell?.district ?? "",
    city: cell?.city ?? "",
    latitude: cell?.latitude != null ? String(cell.latitude) : "",
    longitude: cell?.longitude != null ? String(cell.longitude) : "",
    isOnline: cell?.isOnline ?? false,
    onlineUrl: cell?.onlineUrl ?? "",
    isPublic: cell?.isPublic ?? false,
    description: cell?.description ?? "",
  };

  const nodeOptions = (options.data?.nodes ?? [])
    .filter((n) => n.active)
    .map((n) => ({ value: n.id, label: `${n.name} (${n.typeName})` }));

  return (
    <SideSheetForm<Values, Values>
      open={open}
      onOpenChange={onOpenChange}
      title={cell ? "Editar célula" : "Nova célula"}
      description={cell ? undefined : "Depois de criar, adicione os participantes na ficha."}
      schema={schema}
      defaultValues={defaults}
      submitLabel={cell ? "Salvar" : "Criar célula"}
      width="lg"
      onSubmit={async (v) => {
        const body = {
          name: v.name.trim(),
          kind: v.kind as CellKind,
          weekday: v.weekday === "" ? null : Number(v.weekday),
          startsAt: emptyToNull(v.startsAt),
          endsAt: emptyToNull(v.endsAt),
          frequency: v.frequency as CellFrequency,
          street: emptyToNull(v.street),
          streetNumber: emptyToNull(v.streetNumber),
          district: emptyToNull(v.district),
          city: emptyToNull(v.city),
          latitude: v.latitude.trim() === "" ? null : Number(v.latitude.replace(",", ".")),
          longitude: v.longitude.trim() === "" ? null : Number(v.longitude.replace(",", ".")),
          isOnline: v.isOnline,
          onlineUrl: emptyToNull(v.onlineUrl),
          isPublic: v.isPublic,
          description: emptyToNull(v.description),
          ...(canManage ? { nodeId: v.nodeId || null, branchId: v.branchId || null } : {}),
        };
        if (cell) return cellsApi.update(cell.id, body);
        return cellsApi.create({
          ...body,
          leaders: v.leaderId ? [{ memberId: v.leaderId, role: "LEADER" }] : [],
        });
      }}
      onSuccess={(saved) => {
        void qc.invalidateQueries({ queryKey: cellKeys.all });
        toast.success(cell ? "Célula atualizada." : "Célula criada.");
        if (!cell) navigate(`/celulas/${(saved as CellDetail).id}`);
      }}
    >
      {(form) => (
        <>
          <FormRow control={form.control} name="name" label="Nome da célula">
            {(field) => <Input autoComplete="off" autoFocus {...field} />}
          </FormRow>
          {!cell && (
            <FormRow control={form.control} name="leaderId" label="Líder">
              {(field) => <MemberSelect value={field.value || null} onChange={(id) => field.onChange(id ?? "")} placeholder="Escolher o líder" />}
            </FormRow>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormRow control={form.control} name="kind" label="Tipo">
              {(field) => <SelectField value={field.value} onChange={field.onChange} options={KIND_OPTIONS} />}
            </FormRow>
            <FormRow control={form.control} name="frequency" label="Frequência">
              {(field) => <SelectField value={field.value} onChange={field.onChange} options={FREQUENCY_OPTIONS} />}
            </FormRow>
            <FormRow control={form.control} name="weekday" label="Dia da semana">
              {(field) => (
                <SelectField value={field.value} onChange={field.onChange} options={WEEKDAY_OPTIONS} emptyLabel="Sem dia fixo" placeholder="Escolher" />
              )}
            </FormRow>
            <div className="grid grid-cols-2 gap-2">
              <FormRow control={form.control} name="startsAt" label="Início">
                {(field) => <Input type="time" {...field} />}
              </FormRow>
              <FormRow control={form.control} name="endsAt" label="Fim">
                {(field) => <Input type="time" {...field} />}
              </FormRow>
            </div>
          </div>
          {canManage && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormRow control={form.control} name="nodeId" label="Rede ou supervisão">
                {(field) => (
                  <SelectField value={field.value} onChange={field.onChange} options={nodeOptions} emptyLabel="Nenhuma" placeholder="Escolher" />
                )}
              </FormRow>
              {(options.data?.branches.length ?? 0) > 0 && (
                <FormRow control={form.control} name="branchId" label="Filial">
                  {(field) => (
                    <SelectField
                      value={field.value}
                      onChange={field.onChange}
                      emptyLabel="Nenhuma"
                      placeholder="Escolher"
                      options={(options.data?.branches ?? []).map((b) => ({ value: b.id, label: b.name }))}
                    />
                  )}
                </FormRow>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_6rem]">
            <FormRow control={form.control} name="street" label="Rua">
              {(field) => <Input {...field} />}
            </FormRow>
            <FormRow control={form.control} name="streetNumber" label="Número">
              {(field) => <Input {...field} />}
            </FormRow>
            <FormRow control={form.control} name="district" label="Bairro">
              {(field) => <Input {...field} />}
            </FormRow>
            <FormRow control={form.control} name="city" label="Cidade">
              {(field) => <Input {...field} />}
            </FormRow>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <FormRow control={form.control} name="latitude" label="Latitude (mapa)">
              {(field) => <Input inputMode="decimal" placeholder="-23.55" {...field} />}
            </FormRow>
            <FormRow control={form.control} name="longitude" label="Longitude (mapa)">
              {(field) => <Input inputMode="decimal" placeholder="-46.63" {...field} />}
            </FormRow>
          </div>
          <FormRow control={form.control} name="isOnline" label="Reunião online">
            {(field) => <Switch checked={field.value} onCheckedChange={field.onChange} />}
          </FormRow>
          {form.watch("isOnline") && (
            <FormRow control={form.control} name="onlineUrl" label="Link da reunião">
              {(field) => <Input inputMode="url" placeholder="https://" {...field} />}
            </FormRow>
          )}
          <FormRow control={form.control} name="isPublic" label="Aparece no buscador do site" description="Só dados públicos: nome, dia, horário, bairro e cidade. A prévia fica no Perfil.">
            {(field) => <Switch checked={field.value} onCheckedChange={field.onChange} />}
          </FormRow>
          <FormRow control={form.control} name="description" label="Observações">
            {(field) => <Textarea rows={3} {...field} />}
          </FormRow>
        </>
      )}
    </SideSheetForm>
  );
}
