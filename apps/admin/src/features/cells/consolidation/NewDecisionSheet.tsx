import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { z } from "zod";
import { FormRow, SideSheetForm } from "@/components/kit";
import { MemberSelect } from "@/features/members/shared";
import { SelectField } from "@/features/members/shared/SelectField";
import { cellsApi } from "../shared/cells-api";
import { cellKeys } from "../shared/types";

const schema = z.object({ memberId: z.string().min(1, "Escolha a pessoa."), cellId: z.string() });
type Values = z.infer<typeof schema>;

/** Registrar uma decisão por Cristo que não veio da frequência. */
export function NewDecisionSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const cells = useQuery({ queryKey: [...cellKeys.list, "select"], queryFn: () => cellsApi.list({ limit: 100, status: "ACTIVE" }), staleTime: 60_000 });
  return (
    <SideSheetForm<Values, Values>
      open={open}
      onOpenChange={onOpenChange}
      title="Nova decisão"
      schema={schema}
      defaultValues={{ memberId: "", cellId: "" }}
      width="sm"
      onSubmit={(v) => cellsApi.createConsolidation({ memberId: v.memberId, cellId: v.cellId || null })}
      onSuccess={() => {
        void qc.invalidateQueries({ queryKey: cellKeys.consolidation });
        toast.success("Decisão registrada.");
      }}
    >
      {(form) => (
        <>
          <FormRow control={form.control} name="memberId" label="Pessoa">
            {(field) => <MemberSelect value={field.value || null} onChange={(id) => field.onChange(id ?? "")} placeholder="Buscar pelo nome" clearable={false} />}
          </FormRow>
          <FormRow control={form.control} name="cellId" label="Célula (opcional)">
            {(field) => (
              <SelectField
                value={field.value}
                onChange={field.onChange}
                options={(cells.data?.items ?? []).map((c) => ({ value: c.id, label: c.name }))}
                emptyLabel="Nenhuma"
                placeholder="Escolher"
              />
            )}
          </FormRow>
        </>
      )}
    </SideSheetForm>
  );
}
