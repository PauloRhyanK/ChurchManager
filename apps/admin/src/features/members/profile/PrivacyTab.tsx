import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, Globe, Link2, MessageCircle, ScanFace, ScanSearch, ShieldCheck, ShieldOff, UserCog } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { DateField, FormRow, SideSheetForm, StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { usePermissions } from "@/features/access/hooks/use-permissions";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { FaceCard } from "../face/FaceCard";
import { errorText } from "../shared/helpers";
import { membersApi } from "../shared/members-api";
import { SelectField } from "../shared/SelectField";
import {
  METHOD_OPTIONS,
  PURPOSE_HINT,
  PURPOSE_LABEL,
  memberKeys,
  type ConsentPurpose,
  type ConsentRecord,
  type MemberDetail,
} from "../shared/types";

const PURPOSES: ConsentPurpose[] = ["REGISTRATION", "IMAGE", "COMMUNICATION", "BIOMETRICS", "PHOTO_SEARCH"];
const ICON: Record<ConsentPurpose, typeof Camera> = {
  REGISTRATION: ShieldCheck,
  IMAGE: Camera,
  COMMUNICATION: MessageCircle,
  BIOMETRICS: ScanFace,
  PHOTO_SEARCH: ScanSearch,
};

const grantSchema = z.object({ method: z.string().min(1, "Escolha como foi coletado."), grantedAt: z.string() });
const revokeSchema = z.object({ reason: z.string() });
const siteSchema = z.object({ reason: z.string().trim().min(2, "Informe o motivo.").max(255, "Use até 255 caracteres.") });
const linkSchema = z.object({ adminUserId: z.string() });

export function PrivacyTab({ member, canEdit }: { member: MemberDetail; canEdit: boolean }) {
  const qc = useQueryClient();
  const { can } = usePermissions();
  const [granting, setGranting] = useState<ConsentPurpose | null>(null);
  const [revoking, setRevoking] = useState<ConsentRecord | null>(null);
  const [linking, setLinking] = useState(false);
  const [closingSite, setClosingSite] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: memberKeys.all });

  const consents = useQuery({ queryKey: memberKeys.consents(member.id), queryFn: () => membersApi.consents(member.id) });
  const terms = useQuery({ queryKey: memberKeys.terms, queryFn: membersApi.terms, enabled: granting !== null });
  const users = useQuery({
    queryKey: ["members", "users-options"],
    queryFn: async () => (await api.get<{ items: { id: string; name: string | null; email: string }[] }>("/admin/tenants/me/users")).data.items,
    enabled: linking,
  });
  const all = consents.data?.items ?? [];
  const active = (p: ConsentPurpose) => all.find((c) => c.purpose === p && c.active);
  const history = all.filter((c) => !c.active);
  const canLink = canEdit && can("USERS", "EDIT");

  const unlink = useMutation({
    mutationFn: () => membersApi.setUserLink(member.id, null),
    onSuccess: () => {
      void refresh();
      toast.success("Usuário desligado da ficha.");
    },
    onError: (e) => toast.error(errorText(e)),
  });

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {PURPOSES.map((p) => {
          const c = active(p);
          const Icon = ICON[p];
          return (
            <Card key={p}>
              <CardHeader className="flex-row items-start justify-between gap-2 space-y-0 pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> {PURPOSE_LABEL[p]}
                </CardTitle>
                {c ? <StatusBadge label="Vigente" tone="success" icon={ShieldCheck} /> : <StatusBadge label="Sem consentimento" tone="neutral" icon={ShieldOff} />}
              </CardHeader>
              <CardContent className="space-y-2">
                <p className="text-xs text-muted-foreground">{PURPOSE_HINT[p]}</p>
                {c && (
                  <p className="text-xs">
                    Desde {formatDate(c.grantedAt)} · termo v{c.termVersion} · {METHOD_OPTIONS.find((m) => m.value === c.method)?.label}
                    {c.collectedBy ? ` · ${c.collectedBy}` : ""}
                  </p>
                )}
                {canEdit &&
                  (c ? (
                    <Button size="sm" variant="outline" className="text-destructive" onClick={() => setRevoking(c)}>
                      Revogar
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => setGranting(p)}>
                      Registrar consentimento
                    </Button>
                  ))}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <FaceCard member={member} canEdit={canEdit} hasConsent={!!active("BIOMETRICS")} />

      {history.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Consentimentos revogados</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm">
              {history.map((c) => (
                <li key={c.id} className="text-muted-foreground">
                  {PURPOSE_LABEL[c.purpose]} · de {formatDate(c.grantedAt)} a {c.revokedAt ? formatDate(c.revokedAt) : "—"}
                  {c.revokedReason ? ` · ${c.revokedReason}` : ""}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <UserCog className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Usuário do painel
          </CardTitle>
          {canLink && (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" className="gap-2" onClick={() => setLinking(true)}>
                <Link2 className="h-4 w-4" aria-hidden="true" /> {member.linkedUser ? "Trocar" : "Ligar"}
              </Button>
              {member.linkedUser && (
                <Button size="sm" variant="ghost" disabled={unlink.isPending} onClick={() => unlink.mutate()}>
                  Desligar
                </Button>
              )}
            </div>
          )}
        </CardHeader>
        <CardContent className="text-sm">
          {member.linkedUser ? (
            <>
              {member.linkedUser.name || member.linkedUser.email}
              <span className="text-muted-foreground"> · {member.linkedUser.email}</span>
            </>
          ) : (
            <span className="text-muted-foreground">Nenhum usuário ligado a esta ficha.</span>
          )}
          {!canLink && canEdit && <p className="mt-1 text-xs text-muted-foreground">Ligar exige também a permissão de editar usuários.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Globe className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Conta do site
          </CardTitle>
          {canEdit && member.siteAccount.linked && (
            <Button size="sm" variant="outline" className="text-destructive" onClick={() => setClosingSite(true)}>
              Desligar
            </Button>
          )}
        </CardHeader>
        <CardContent className="text-sm">
          {member.siteAccount.linked ? (
            <>Ligada{member.siteAccount.linkedAt ? ` desde ${formatDate(member.siteAccount.linkedAt)}` : ""}. A pessoa vê os próprios dados na área do membro.</>
          ) : (
            <span className="text-muted-foreground">Nenhuma conta do site ligada a esta ficha.</span>
          )}
        </CardContent>
      </Card>

      <SideSheetForm<z.infer<typeof siteSchema>, z.infer<typeof siteSchema>>
        open={closingSite}
        onOpenChange={setClosingSite}
        title="Desligar conta do site"
        description="A conta perde o acesso aos dados desta ficha na hora, e as correções pendentes são canceladas. Para voltar, a pessoa pede de novo no site e a equipe aprova."
        schema={siteSchema}
        defaultValues={{ reason: "" }}
        submitLabel="Desligar"
        onSubmit={(v) => membersApi.unlinkSiteAccount(member.id, v.reason)}
        onSuccess={() => {
          void refresh();
          toast.success("Conta do site desligada.");
        }}
      >
        {(form) => (
          <FormRow control={form.control} name="reason" label="Motivo" description="Fica no histórico da ficha. Só a equipe vê.">
            {(f) => <Input maxLength={255} {...f} />}
          </FormRow>
        )}
      </SideSheetForm>

      <SideSheetForm<z.infer<typeof grantSchema>, z.infer<typeof grantSchema>>
        open={granting !== null}
        onOpenChange={(o) => !o && setGranting(null)}
        title={granting ? `Consentimento: ${PURPOSE_LABEL[granting]}` : "Consentimento"}
        description="O texto do termo vigente fica guardado como foi aceito."
        schema={grantSchema}
        defaultValues={{ method: "IN_PERSON", grantedAt: "" }}
        submitLabel="Registrar"
        onSubmit={(v) => membersApi.grantConsent(member.id, { purpose: granting as ConsentPurpose, method: v.method, grantedAt: v.grantedAt || null })}
        onSuccess={() => {
          void refresh();
          toast.success("Consentimento registrado.");
        }}
      >
        {(form) => (
          <>
            <div className="rounded-md bg-muted p-3 text-sm">
              {terms.data?.items.find((t) => t.purpose === granting)?.text ?? "Carregando termo…"}
            </div>
            <FormRow control={form.control} name="method" label="Como foi coletado">
              {(f) => <SelectField value={f.value} onChange={f.onChange} options={METHOD_OPTIONS} />}
            </FormRow>
            <FormRow control={form.control} name="grantedAt" label="Data" description="Em branco = hoje.">
              {(f) => <DateField {...f} className="w-full" />}
            </FormRow>
          </>
        )}
      </SideSheetForm>

      <SideSheetForm<z.infer<typeof revokeSchema>, z.infer<typeof revokeSchema>>
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={revoking ? `Revogar: ${PURPOSE_LABEL[revoking.purpose]}` : "Revogar"}
        schema={revokeSchema}
        defaultValues={{ reason: "" }}
        submitLabel="Revogar"
        onSubmit={(v) => membersApi.revokeConsent(member.id, (revoking as ConsentRecord).id, v.reason.trim() || null)}
        onSuccess={() => {
          void refresh();
          toast.success("Consentimento revogado.");
        }}
      >
        {(form) => (
          <>
            {revoking?.purpose === "BIOMETRICS" && (
              <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
                Revogar apaga o perfil facial, as amostras e as fotos de referência desta pessoa. Não dá para desfazer.
              </p>
            )}
            {revoking?.purpose === "PHOTO_SEARCH" && (
              <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
                Revogar apaga a foto do rosto e as fotos encontradas pelo reconhecimento. Não dá para desfazer.
              </p>
            )}
            <FormRow control={form.control} name="reason" label="Motivo (opcional)">
              {(f) => <Input {...f} />}
            </FormRow>
          </>
        )}
      </SideSheetForm>

      <SideSheetForm<z.infer<typeof linkSchema>, z.infer<typeof linkSchema>>
        open={linking}
        onOpenChange={setLinking}
        title="Ligar a um usuário do painel"
        description="A pessoa passa a ser a ficha deste usuário."
        schema={linkSchema}
        defaultValues={{ adminUserId: member.linkedUser?.id ?? "" }}
        onSubmit={(v) => membersApi.setUserLink(member.id, v.adminUserId || null)}
        onSuccess={() => {
          void refresh();
          toast.success("Usuário ligado.");
        }}
      >
        {(form) => (
          <FormRow control={form.control} name="adminUserId" label="Usuário">
            {(f) => (
              <SelectField
                value={f.value}
                onChange={f.onChange}
                emptyLabel="Nenhum"
                placeholder={users.isLoading ? "Carregando…" : "Escolher usuário"}
                options={(users.data ?? []).map((u) => ({ value: u.id, label: u.name ? `${u.name} (${u.email})` : u.email }))}
              />
            )}
          </FormRow>
        )}
      </SideSheetForm>
    </div>
  );
}
