import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import { DateField, FormRow, PhoneField, SideSheetForm } from "@/components/kit";
import { Input } from "@/components/ui/input";
import { membersApi } from "../shared/members-api";
import { SelectField } from "../shared/SelectField";
import { STATUS_OPTIONS, memberKeys, type MemberStatus } from "../shared/types";
import { useMemberOptions } from "../shared/use-member-options";

const schema = z.object({
  fullName: z.string().trim().min(2, "Informe o nome completo."),
  phone: z.string(),
  birthDate: z.string(),
  status: z.string(),
  branchId: z.string(),
});
type Values = z.infer<typeof schema>;

export interface NewMemberSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Situação inicial. Padrão: visitante. */
  defaultStatus?: MemberStatus;
}

/** Cadastro rápido: só o mínimo. O resto se completa na ficha. */
export function NewMemberSheet({ open, onOpenChange, defaultStatus = "VISITOR" }: NewMemberSheetProps) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const options = useMemberOptions();
  const defaults: Values = { fullName: "", phone: "", birthDate: "", status: defaultStatus, branchId: "" };

  return (
    <SideSheetForm<Values, Values>
      open={open}
      onOpenChange={onOpenChange}
      title="Nova pessoa"
      description="Só o essencial. O resto você completa na ficha."
      schema={schema}
      defaultValues={defaults}
      submitLabel="Cadastrar"
      onSubmit={(v) =>
        membersApi.create({
          fullName: v.fullName.trim(),
          phone: v.phone || null,
          birthDate: v.birthDate || null,
          status: v.status as MemberStatus,
          branchId: v.branchId || null,
        })
      }
      onSuccess={(created) => {
        void qc.invalidateQueries({ queryKey: memberKeys.all });
        toast.success("Pessoa cadastrada.");
        navigate(`/pessoas/${(created as { id: string }).id}`);
      }}
    >
      {(form) => (
        <>
          <FormRow control={form.control} name="fullName" label="Nome completo">
            {(field) => <Input autoComplete="off" autoFocus {...field} />}
          </FormRow>
          <FormRow control={form.control} name="phone" label="Telefone" description="Com DDD. Também serve para o WhatsApp.">
            {(field) => <PhoneField {...field} />}
          </FormRow>
          <FormRow control={form.control} name="birthDate" label="Nascimento">
            {(field) => <DateField {...field} className="w-full" />}
          </FormRow>
          <FormRow control={form.control} name="status" label="Situação">
            {(field) => <SelectField value={field.value} onChange={field.onChange} options={STATUS_OPTIONS} />}
          </FormRow>
          {options.branches.length > 0 && (
            <FormRow control={form.control} name="branchId" label="Filial">
              {(field) => (
                <SelectField
                  value={field.value}
                  onChange={field.onChange}
                  emptyLabel="Nenhuma"
                  placeholder="Escolher filial"
                  options={options.branches.map((b) => ({ value: b.id, label: b.name }))}
                />
              )}
            </FormRow>
          )}
        </>
      )}
    </SideSheetForm>
  );
}
