import { useQueryClient } from "@tanstack/react-query";
import { Church, Droplets, Pencil } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { DateField, FormRow, IconButton, SideSheetForm } from "@/components/kit";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/format";
import { nn } from "../shared/helpers";
import { Info, InfoGrid } from "../shared/info";
import { membersApi } from "../shared/members-api";
import { SelectField } from "../shared/SelectField";
import { ADMISSION_OPTIONS, memberKeys, type MemberDetail } from "../shared/types";
import { useMemberOptions } from "../shared/use-member-options";

const schema = z.object({
  titleId: z.string(),
  branchId: z.string(),
  conversionDate: z.string(),
  waterBaptismDate: z.string(),
  waterBaptismChurch: z.string(),
  holySpiritBaptismDate: z.string(),
  membershipDate: z.string(),
  admissionType: z.string(),
  originChurch: z.string(),
  occupation: z.string(),
  education: z.string(),
  howFoundChurch: z.string(),
});
type Values = z.infer<typeof schema>;

const d = (v: string | null) => (v ? formatDate(v) : null);

export function ChurchLifeTab({ member, canEdit }: { member: MemberDetail; canEdit: boolean }) {
  const qc = useQueryClient();
  const options = useMemberOptions();
  const [open, setOpen] = useState(false);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Church className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Vida na igreja
          </CardTitle>
          {canEdit && <IconButton icon={Pencil} label="Editar vida eclesiástica" onClick={() => setOpen(true)} />}
        </CardHeader>
        <CardContent>
          <InfoGrid>
            <Info label="Situação">{member.statusReason ? `${member.statusReason}` : null}</Info>
            <Info label="Cargo">{member.title?.name}</Info>
            <Info label="Filial">{member.branch?.name}</Info>
            <Info label="Admissão">{d(member.membershipDate)}</Info>
            <Info label="Forma de admissão">{ADMISSION_OPTIONS.find((o) => o.value === member.admissionType)?.label}</Info>
            <Info label="Igreja de origem">{member.originChurch}</Info>
            <Info label="Como conheceu a igreja">{member.howFoundChurch}</Info>
          </InfoGrid>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Droplets className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Conversão e batismo
          </CardTitle>
        </CardHeader>
        <CardContent>
          <InfoGrid>
            <Info label="Conversão">{d(member.conversionDate)}</Info>
            <Info label="Batismo nas águas">{d(member.waterBaptismDate)}</Info>
            <Info label="Igreja do batismo">{member.waterBaptismChurch}</Info>
            <Info label="Batismo no Espírito Santo">{d(member.holySpiritBaptismDate)}</Info>
            <Info label="Profissão">{member.occupation}</Info>
            <Info label="Escolaridade">{member.education}</Info>
          </InfoGrid>
        </CardContent>
      </Card>

      <SideSheetForm<Values, Values>
        open={open}
        onOpenChange={setOpen}
        title="Vida eclesiástica"
        width="lg"
        schema={schema}
        defaultValues={{
          titleId: member.titleId ?? "",
          branchId: member.branchId ?? "",
          conversionDate: member.conversionDate ?? "",
          waterBaptismDate: member.waterBaptismDate ?? "",
          waterBaptismChurch: member.waterBaptismChurch ?? "",
          holySpiritBaptismDate: member.holySpiritBaptismDate ?? "",
          membershipDate: member.membershipDate ?? "",
          admissionType: member.admissionType ?? "",
          originChurch: member.originChurch ?? "",
          occupation: member.occupation ?? "",
          education: member.education ?? "",
          howFoundChurch: member.howFoundChurch ?? "",
        }}
        onSubmit={(v) =>
          membersApi.update(member.id, {
            titleId: v.titleId || null,
            branchId: v.branchId || null,
            conversionDate: v.conversionDate || null,
            waterBaptismDate: v.waterBaptismDate || null,
            waterBaptismChurch: nn(v.waterBaptismChurch),
            holySpiritBaptismDate: v.holySpiritBaptismDate || null,
            membershipDate: v.membershipDate || null,
            admissionType: v.admissionType || null,
            originChurch: nn(v.originChurch),
            occupation: nn(v.occupation),
            education: nn(v.education),
            howFoundChurch: nn(v.howFoundChurch),
          })
        }
        onSuccess={() => {
          void qc.invalidateQueries({ queryKey: memberKeys.all });
          toast.success("Salvo.");
        }}
      >
        {(form) => (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormRow control={form.control} name="titleId" label="Cargo">
                {(f) => (
                  <SelectField value={f.value} onChange={f.onChange} emptyLabel="Nenhum" options={options.titles.map((t) => ({ value: t.id, label: t.name }))} />
                )}
              </FormRow>
              <FormRow control={form.control} name="branchId" label="Filial">
                {(f) => (
                  <SelectField value={f.value} onChange={f.onChange} emptyLabel="Nenhuma" options={options.branches.map((b) => ({ value: b.id, label: b.name }))} />
                )}
              </FormRow>
              <FormRow control={form.control} name="conversionDate" label="Conversão">
                {(f) => <DateField {...f} className="w-full" />}
              </FormRow>
              <FormRow control={form.control} name="waterBaptismDate" label="Batismo nas águas">
                {(f) => <DateField {...f} className="w-full" />}
              </FormRow>
              <FormRow control={form.control} name="holySpiritBaptismDate" label="Batismo no Espírito Santo">
                {(f) => <DateField {...f} className="w-full" />}
              </FormRow>
              <FormRow control={form.control} name="membershipDate" label="Data de admissão">
                {(f) => <DateField {...f} className="w-full" />}
              </FormRow>
              <FormRow control={form.control} name="admissionType" label="Forma de admissão">
                {(f) => <SelectField value={f.value} onChange={f.onChange} emptyLabel="Não informar" options={ADMISSION_OPTIONS} />}
              </FormRow>
            </div>
            <FormRow control={form.control} name="waterBaptismChurch" label="Igreja do batismo">
              {(f) => <Input {...f} />}
            </FormRow>
            <FormRow control={form.control} name="originChurch" label="Igreja de origem">
              {(f) => <Input {...f} />}
            </FormRow>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormRow control={form.control} name="occupation" label="Profissão">
                {(f) => <Input {...f} />}
              </FormRow>
              <FormRow control={form.control} name="education" label="Escolaridade">
                {(f) => <Input {...f} />}
              </FormRow>
            </div>
            <FormRow control={form.control} name="howFoundChurch" label="Como conheceu a igreja">
              {(f) => <Input {...f} />}
            </FormRow>
          </>
        )}
      </SideSheetForm>
    </div>
  );
}
