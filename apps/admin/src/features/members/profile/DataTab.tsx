import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, MapPin, Pencil, Phone, UserRound, ListPlus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { CpfField, DateField, FormRow, IconButton, PhoneField, SideSheetForm } from "@/components/kit";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { formatCpf, formatDate, formatPhone } from "@/lib/format";
import { nn } from "../shared/helpers";
import { Info, InfoGrid } from "../shared/info";
import { membersApi, type MemberBody } from "../shared/members-api";
import { SelectField } from "../shared/SelectField";
import { MARITAL_OPTIONS, SEX_OPTIONS, memberKeys, type FieldDefinition, type MemberDetail } from "../shared/types";

const label = (opts: { value: string; label: string }[], v: string | null) => opts.find((o) => o.value === v)?.label ?? null;

function Section({ title, icon: Icon, onEdit, children }: { title: string; icon: typeof Phone; onEdit?: () => void; children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> {title}
        </CardTitle>
        {onEdit && <IconButton icon={Pencil} label={`Editar ${title.toLowerCase()}`} onClick={onEdit} />}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** Salva uma parte da ficha e atualiza as telas. */
function useSave(id: string) {
  const qc = useQueryClient();
  return {
    save: (body: MemberBody) => membersApi.update(id, body),
    done: () => {
      void qc.invalidateQueries({ queryKey: memberKeys.all });
      toast.success("Salvo.");
    },
  };
}

const identitySchema = z.object({
  fullName: z.string().trim().min(2, "Informe o nome completo."),
  socialName: z.string(),
  cpf: z.string().refine((v) => v === "" || v.length === 11, "CPF deve ter 11 dígitos."),
  rg: z.string(),
  birthDate: z.string(),
  sex: z.string(),
  maritalStatus: z.string(),
  weddingDate: z.string(),
});
const contactSchema = z.object({ email: z.string(), phone: z.string(), phoneIsWhatsapp: z.boolean() });
const addressSchema = z.object({
  zipCode: z.string(),
  street: z.string(),
  streetNumber: z.string(),
  complement: z.string(),
  district: z.string(),
  city: z.string(),
  state: z.string(),
});
const notesSchema = z.object({ adminNotes: z.string() });
const customSchema = z.object({ values: z.record(z.string()) });

export function DataTab({ member, canEdit }: { member: MemberDetail; canEdit: boolean }) {
  const [editing, setEditing] = useState<null | "identity" | "contact" | "address" | "notes" | "custom">(null);
  const { save, done } = useSave(member.id);
  const close = (o: boolean) => !o && setEditing(null);
  const fields = useQuery({ queryKey: memberKeys.fields, queryFn: membersApi.fields });
  const defs = (fields.data?.items ?? []).filter((f) => f.active);
  const edit = (k: NonNullable<typeof editing>) => (canEdit ? () => setEditing(k) : undefined);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Section title="Dados pessoais" icon={UserRound} onEdit={edit("identity")}>
        <InfoGrid>
          <Info label="Nome completo">{member.fullName}</Info>
          <Info label="Nome social">{member.socialName}</Info>
          <Info label="CPF">{member.cpf ? (member.cpfMasked ? member.cpf : formatCpf(member.cpf)) : null}</Info>
          <Info label="RG">{member.rg}</Info>
          <Info label="Nascimento">{member.birthDate ? formatDate(member.birthDate) : null}</Info>
          <Info label="Sexo">{label(SEX_OPTIONS, member.sex)}</Info>
          <Info label="Estado civil">{label(MARITAL_OPTIONS, member.maritalStatus)}</Info>
          <Info label="Casamento">{member.weddingDate ? formatDate(member.weddingDate) : null}</Info>
        </InfoGrid>
      </Section>

      <Section title="Contato" icon={Phone} onEdit={edit("contact")}>
        <InfoGrid>
          <Info label="Telefone">{member.phone ? formatPhone(member.phone) : null}</Info>
          <Info label="WhatsApp">{member.phone ? (member.phoneIsWhatsapp ? "Sim" : "Não") : null}</Info>
          <Info label="E-mail">{member.email}</Info>
        </InfoGrid>
      </Section>

      <Section title="Endereço" icon={MapPin} onEdit={edit("address")}>
        <InfoGrid>
          <Info label="CEP">{member.zipCode ? `${member.zipCode.slice(0, 5)}-${member.zipCode.slice(5)}` : null}</Info>
          <Info label="Rua">{[member.street, member.streetNumber].filter(Boolean).join(", ") || null}</Info>
          <Info label="Complemento">{member.complement}</Info>
          <Info label="Bairro">{member.district}</Info>
          <Info label="Cidade">{[member.city, member.state].filter(Boolean).join(" / ") || null}</Info>
        </InfoGrid>
      </Section>

      {defs.length > 0 && (
        <Section title="Campos da igreja" icon={ListPlus} onEdit={edit("custom")}>
          <InfoGrid>
            {defs.map((d) => (
              <Info key={d.id} label={d.label}>
                {formatCustom(d, member.customFields[d.key])}
              </Info>
            ))}
          </InfoGrid>
        </Section>
      )}

      {canEdit && (
        <Section title="Observações restritas" icon={Lock} onEdit={edit("notes")}>
          <p className="whitespace-pre-wrap text-sm">{member.adminNotes || <span className="text-muted-foreground">—</span>}</p>
          <p className="mt-2 text-xs text-muted-foreground">Só quem pode editar Pessoas enxerga estas observações.</p>
        </Section>
      )}

      <SideSheetForm<z.infer<typeof identitySchema>, z.infer<typeof identitySchema>>
        open={editing === "identity"}
        onOpenChange={close}
        title="Dados pessoais"
        width="lg"
        schema={identitySchema}
        defaultValues={{
          fullName: member.fullName,
          socialName: member.socialName ?? "",
          cpf: member.cpfMasked ? "" : (member.cpf ?? ""),
          rg: member.rg ?? "",
          birthDate: member.birthDate ?? "",
          sex: member.sex ?? "",
          maritalStatus: member.maritalStatus ?? "",
          weddingDate: member.weddingDate ?? "",
        }}
        onSubmit={(v) =>
          save({
            fullName: v.fullName.trim(),
            socialName: nn(v.socialName),
            cpf: v.cpf || null,
            rg: nn(v.rg),
            birthDate: v.birthDate || null,
            sex: v.sex || null,
            maritalStatus: v.maritalStatus || null,
            weddingDate: v.weddingDate || null,
          })
        }
        onSuccess={done}
      >
        {(form) => (
          <>
            <FormRow control={form.control} name="fullName" label="Nome completo">
              {(f) => <Input {...f} />}
            </FormRow>
            <FormRow control={form.control} name="socialName" label="Nome social">
              {(f) => <Input {...f} />}
            </FormRow>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormRow control={form.control} name="cpf" label="CPF">
                {(f) => <CpfField {...f} />}
              </FormRow>
              <FormRow control={form.control} name="rg" label="RG">
                {(f) => <Input {...f} />}
              </FormRow>
              <FormRow control={form.control} name="birthDate" label="Nascimento">
                {(f) => <DateField {...f} className="w-full" />}
              </FormRow>
              <FormRow control={form.control} name="sex" label="Sexo">
                {(f) => <SelectField value={f.value} onChange={f.onChange} options={SEX_OPTIONS} emptyLabel="Não informar" />}
              </FormRow>
              <FormRow control={form.control} name="maritalStatus" label="Estado civil">
                {(f) => <SelectField value={f.value} onChange={f.onChange} options={MARITAL_OPTIONS} emptyLabel="Não informar" />}
              </FormRow>
              <FormRow control={form.control} name="weddingDate" label="Data do casamento">
                {(f) => <DateField {...f} className="w-full" />}
              </FormRow>
            </div>
          </>
        )}
      </SideSheetForm>

      <SideSheetForm<z.infer<typeof contactSchema>, z.infer<typeof contactSchema>>
        open={editing === "contact"}
        onOpenChange={close}
        title="Contato"
        schema={contactSchema}
        defaultValues={{ email: member.email ?? "", phone: member.phone ?? "", phoneIsWhatsapp: member.phoneIsWhatsapp }}
        onSubmit={(v) => save({ email: nn(v.email), phone: v.phone || null, phoneIsWhatsapp: v.phoneIsWhatsapp })}
        onSuccess={done}
      >
        {(form) => (
          <>
            <FormRow control={form.control} name="phone" label="Telefone">
              {(f) => <PhoneField {...f} />}
            </FormRow>
            <FormRow control={form.control} name="phoneIsWhatsapp" label="É WhatsApp">
              {(f) => <Switch checked={f.value} onCheckedChange={f.onChange} ref={f.ref} />}
            </FormRow>
            <FormRow control={form.control} name="email" label="E-mail">
              {(f) => <Input type="email" autoComplete="off" {...f} />}
            </FormRow>
          </>
        )}
      </SideSheetForm>

      <SideSheetForm<z.infer<typeof addressSchema>, z.infer<typeof addressSchema>>
        open={editing === "address"}
        onOpenChange={close}
        title="Endereço"
        schema={addressSchema}
        defaultValues={{
          zipCode: member.zipCode ?? "",
          street: member.street ?? "",
          streetNumber: member.streetNumber ?? "",
          complement: member.complement ?? "",
          district: member.district ?? "",
          city: member.city ?? "",
          state: member.state ?? "",
        }}
        onSubmit={(v) =>
          save({
            zipCode: v.zipCode.replace(/\D/g, "") || null,
            street: nn(v.street),
            streetNumber: nn(v.streetNumber),
            complement: nn(v.complement),
            district: nn(v.district),
            city: nn(v.city),
            state: nn(v.state),
          })
        }
        onSuccess={done}
      >
        {(form) => (
          <>
            <FormRow
              control={form.control}
              name="zipCode"
              label="CEP"
              description="Ao completar 8 dígitos, preenchemos o endereço (só o CEP sai do navegador)."
            >
              {(f) => (
                <Input
                  inputMode="numeric"
                  maxLength={9}
                  {...f}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
                    f.onChange(digits);
                    if (digits.length === 8) void fillFromCep(digits, form.setValue);
                  }}
                />
              )}
            </FormRow>
            <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
              <FormRow control={form.control} name="street" label="Rua">
                {(f) => <Input {...f} />}
              </FormRow>
              <FormRow control={form.control} name="streetNumber" label="Número">
                {(f) => <Input {...f} />}
              </FormRow>
            </div>
            <FormRow control={form.control} name="complement" label="Complemento">
              {(f) => <Input {...f} />}
            </FormRow>
            <FormRow control={form.control} name="district" label="Bairro">
              {(f) => <Input {...f} />}
            </FormRow>
            <div className="grid gap-4 sm:grid-cols-[1fr_6rem]">
              <FormRow control={form.control} name="city" label="Cidade">
                {(f) => <Input {...f} />}
              </FormRow>
              <FormRow control={form.control} name="state" label="UF">
                {(f) => <Input maxLength={2} {...f} onChange={(e) => f.onChange(e.target.value.toUpperCase())} />}
              </FormRow>
            </div>
          </>
        )}
      </SideSheetForm>

      <SideSheetForm<z.infer<typeof notesSchema>, z.infer<typeof notesSchema>>
        open={editing === "notes"}
        onOpenChange={close}
        title="Observações restritas"
        schema={notesSchema}
        defaultValues={{ adminNotes: member.adminNotes ?? "" }}
        onSubmit={(v) => save({ adminNotes: nn(v.adminNotes) })}
        onSuccess={done}
      >
        {(form) => (
          <FormRow control={form.control} name="adminNotes" label="Observações" description="Visíveis só a quem pode editar Pessoas.">
            {(f) => <Textarea rows={8} {...f} />}
          </FormRow>
        )}
      </SideSheetForm>

      <SideSheetForm<z.infer<typeof customSchema>, z.infer<typeof customSchema>>
        open={editing === "custom"}
        onOpenChange={close}
        title="Campos da igreja"
        schema={customSchema}
        defaultValues={{
          values: Object.fromEntries(defs.map((d) => [d.key, String(member.customFields[d.key] ?? "")])),
        }}
        onSubmit={(v) => {
          const out: Record<string, string | number | boolean | null> = {};
          for (const d of defs) {
            const raw = (v.values[d.key] ?? "").trim();
            out[d.key] = raw === "" ? null : d.type === "NUMBER" ? Number(raw) : d.type === "BOOLEAN" ? raw === "true" : raw;
          }
          return save({ customFields: out });
        }}
        onSuccess={done}
      >
        {(form) => (
          <>
            {defs.map((d) => (
              <FormRow
                key={d.id}
                control={form.control}
                name={`values.${d.key}` as "values"}
                label={d.label + (d.required ? " *" : "")}
              >
                {(f) => <CustomInput def={d} value={f.value as unknown as string} onChange={f.onChange as (v: string) => void} />}
              </FormRow>
            ))}
          </>
        )}
      </SideSheetForm>
    </div>
  );
}

function formatCustom(d: FieldDefinition, v: string | number | boolean | undefined): string | null {
  if (v === undefined || v === "") return null;
  if (d.type === "BOOLEAN") return v ? "Sim" : "Não";
  if (d.type === "DATE") return formatDate(String(v));
  return String(v);
}

function CustomInput({ def, value, onChange }: { def: FieldDefinition; value: string; onChange: (v: string) => void }) {
  if (def.type === "SELECT") {
    return <SelectField value={value} onChange={onChange} emptyLabel="Nenhum" options={(def.options ?? []).map((o) => ({ value: o, label: o }))} />;
  }
  if (def.type === "BOOLEAN") {
    return (
      <SelectField
        value={value}
        onChange={onChange}
        emptyLabel="Não informado"
        options={[
          { value: "true", label: "Sim" },
          { value: "false", label: "Não" },
        ]}
      />
    );
  }
  if (def.type === "DATE") return <DateField value={value} onChange={onChange} className="w-full" />;
  return <Input type={def.type === "NUMBER" ? "number" : "text"} value={value ?? ""} onChange={(e) => onChange(e.target.value)} />;
}

/** ViaCEP direto do navegador: sai só o CEP, nenhum dado da pessoa. */
async function fillFromCep(cep: string, setValue: (name: "street" | "district" | "city" | "state", v: string) => void) {
  try {
    const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
    if (!res.ok) return;
    const d = (await res.json()) as { erro?: boolean; logradouro?: string; bairro?: string; localidade?: string; uf?: string };
    if (d.erro) return;
    if (d.logradouro) setValue("street", d.logradouro);
    if (d.bairro) setValue("district", d.bairro);
    if (d.localidade) setValue("city", d.localidade);
    if (d.uf) setValue("state", d.uf);
  } catch {
    // Opcional: sem rede ou bloqueado, a pessoa digita o endereço.
  }
}
