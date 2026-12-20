import { Archive, Pencil, Plus, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { DataTable, FilterBar, FormRow, IconButton, SideSheetForm, usePagedQuery, type DataTableColumn } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { getApiErrorMessage } from "@/lib/api";
import { formatPhone } from "@/lib/format";
import { LEDGER_KEY, ledgerApi, useInvalidateLedger, type LedgerContact } from "../shared";

const contactSchema = z
  .object({
    name: z.string().trim().min(1, "Informe o nome.").max(255, "Máximo de 255 caracteres."),
    isCompany: z.boolean(),
    document: z.string(),
    email: z.string().max(255).refine((v) => !v || /^\S+@\S+\.\S+$/.test(v), "E-mail inválido."),
    phone: z.string().max(20, "Máximo de 20 caracteres."),
    pixKey: z.string().max(140),
    notes: z.string().max(2000),
  })
  .superRefine((v, ctx) => {
    const d = v.document.replace(/\D/g, "");
    if (d && d.length !== (v.isCompany ? 14 : 11)) {
      ctx.addIssue({ code: "custom", path: ["document"], message: v.isCompany ? "CNPJ deve ter 14 dígitos." : "CPF deve ter 11 dígitos." });
    }
  });
type ContactValues = z.infer<typeof contactSchema>;

/** Fornecedores, favorecidos e pagadores externos. */
export function ContactsTab() {
  const invalidate = useInvalidateLedger();
  const table = usePagedQuery<LedgerContact, never>({
    queryKey: [...LEDGER_KEY, "contacts"],
    queryFn: (params) => ledgerApi.contacts(params),
    paramPrefix: "forn_",
  });
  const [editing, setEditing] = useState<LedgerContact | "new" | null>(null);

  const columns: DataTableColumn<LedgerContact>[] = [
    { id: "name", header: "Nome", primary: true, cell: (c) => <span className="font-medium">{c.name}</span> },
    { id: "kind", header: "Tipo", cell: (c) => (c.isCompany ? "Empresa" : "Pessoa"), hideOnMobile: true },
    { id: "document", header: "CPF / CNPJ", cell: (c) => c.document ?? "—", hideOnMobile: true },
    { id: "phone", header: "Telefone", cell: (c) => (c.phone ? formatPhone(c.phone) : "—") },
    {
      id: "actions",
      header: <span className="sr-only">Ações</span>,
      className: "w-24",
      cell: (c) => (
        <span className="flex justify-end">
          <IconButton icon={Pencil} label="Editar" onClick={() => setEditing(c)} />
          <IconButton
            icon={Archive}
            label="Arquivar"
            onClick={async () => {
              try {
                await ledgerApi.archiveContact(c.id);
                await invalidate();
              } catch (err) {
                toast.error(getApiErrorMessage(err));
              }
            }}
          />
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <FilterBar
        search={{ value: table.search, onChange: table.setSearch, placeholder: "Buscar por nome, documento ou e-mail" }}
        actions={
          <Button className="gap-2" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Novo fornecedor
          </Button>
        }
      />
      <DataTable
        columns={columns}
        rowKey={(c) => c.id}
        {...table.tableProps}
        empty={{ title: "Nenhum fornecedor", description: "Cadastre quem você paga ou de quem recebe.", icon: Users }}
      />
      {editing && (
        <SideSheetForm<ContactValues, ContactValues>
          open
          onOpenChange={(o) => !o && setEditing(null)}
          title={editing === "new" ? "Novo fornecedor ou favorecido" : "Editar cadastro"}
          schema={contactSchema}
          defaultValues={{
            name: editing === "new" ? "" : editing.name,
            isCompany: editing === "new" ? true : editing.isCompany,
            document: editing === "new" ? "" : (editing.document ?? ""),
            email: editing === "new" ? "" : (editing.email ?? ""),
            phone: editing === "new" ? "" : (editing.phone ?? ""),
            pixKey: editing === "new" ? "" : (editing.pixKey ?? ""),
            notes: editing === "new" ? "" : (editing.notes ?? ""),
          }}
          onSubmit={async (v) => {
            const body = {
              name: v.name,
              isCompany: v.isCompany,
              document: v.document.replace(/\D/g, "") || null,
              email: v.email.trim() || null,
              phone: v.phone.replace(/\D/g, "") || null,
              pixKey: v.pixKey.trim() || null,
              notes: v.notes.trim() || null,
            };
            if (editing === "new") await ledgerApi.createContact(body);
            else await ledgerApi.updateContact(editing.id, body);
            await invalidate();
          }}
          onSuccess={() => toast.success("Cadastro salvo.")}
        >
          {(form) => {
            const company = form.watch("isCompany");
            return (
              <>
                <FormRow control={form.control} name="name" label="Nome">
                  {(f) => <Input {...f} maxLength={255} />}
                </FormRow>
                <FormRow control={form.control} name="isCompany" label="É empresa (CNPJ)">
                  {(f) => <Switch checked={f.value} onCheckedChange={f.onChange} aria-label="É empresa" />}
                </FormRow>
                <FormRow control={form.control} name="document" label={company ? "CNPJ" : "CPF"}>
                  {(f) => <Input {...f} inputMode="numeric" maxLength={18} />}
                </FormRow>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormRow control={form.control} name="email" label="E-mail">
                    {(f) => <Input {...f} type="email" maxLength={255} />}
                  </FormRow>
                  <FormRow control={form.control} name="phone" label="Telefone">
                    {(f) => <Input {...f} inputMode="tel" maxLength={20} />}
                  </FormRow>
                </div>
                <FormRow control={form.control} name="pixKey" label="Chave Pix">
                  {(f) => <Input {...f} maxLength={140} />}
                </FormRow>
                <FormRow control={form.control} name="notes" label="Observações">
                  {(f) => <Input {...f} maxLength={2000} />}
                </FormRow>
              </>
            );
          }}
        </SideSheetForm>
      )}
    </div>
  );
}
