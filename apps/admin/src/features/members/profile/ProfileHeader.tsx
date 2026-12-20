import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, Camera, IdCard, ImagePlus, ImageOff, RefreshCw, RotateCcw } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, DateField, FormRow, IconButton, PersonAvatar, SideSheetForm, StatusBadge, statusProps } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/format";
import { errorText, shrinkImage } from "../shared/helpers";
import { membersApi } from "../shared/members-api";
import { SelectField } from "../shared/SelectField";
import { MEMBER_STATUS, STATUS_OPTIONS, memberKeys, type MemberDetail, type MemberStatus } from "../shared/types";

const statusSchema = z.object({ status: z.string().min(1, "Escolha a situação."), reason: z.string(), date: z.string() });
type StatusValues = z.infer<typeof statusSchema>;

export function ProfileHeader({ member, canEdit }: { member: MemberDetail; canEdit: boolean }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: memberKeys.all });

  const photo = useMutation({
    mutationFn: async (file: File) => membersApi.setPhoto(member.id, await shrinkImage(file)),
    onSuccess: () => {
      void refresh();
      toast.success("Foto atualizada.");
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const removePhoto = useMutation({
    mutationFn: () => membersApi.removePhoto(member.id),
    onSuccess: () => {
      void refresh();
      toast.success("Foto removida.");
    },
    onError: (e) => toast.error(errorText(e)),
  });

  function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) photo.mutate(file);
  }

  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-card p-4 sm:flex-row sm:items-center">
      <div className="flex items-center gap-4">
        <div className="relative flex-none">
          <PersonAvatar name={member.fullName} photoUrl={member.photoUrl} size="xl" />
          {photo.isPending && (
            <span className="absolute inset-0 flex items-center justify-center rounded-full bg-background/70 text-xs">Enviando…</span>
          )}
        </div>
        {canEdit && (
          <div className="flex flex-col gap-1 sm:hidden">
            <PhotoButtons />
          </div>
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-1">
        <h2 className="truncate text-xl font-semibold">{member.socialName || member.fullName}</h2>
        {member.socialName && <p className="truncate text-sm text-muted-foreground">{member.fullName}</p>}
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <StatusBadge {...statusProps(MEMBER_STATUS, member.status)} />
          {member.registrationNumber != null && <span>Matrícula {member.registrationNumber}</span>}
          {member.title && <span>· {member.title.name}</span>}
          {member.branch && <span>· {member.branch.name}</span>}
          {member.archivedAt && <StatusBadge label="Arquivada" tone="neutral" icon={Archive} />}
        </div>
        {member.statusChangedAt && (
          <p className="text-xs text-muted-foreground">Situação desde {formatDate(member.statusChangedAt)}</p>
        )}
      </div>

      {canEdit && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="hidden sm:inline-flex">
            <PhotoButtons />
          </span>
          <Button variant="outline" size="sm" className="gap-2" onClick={() => setStatusOpen(true)}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" /> Mudar situação
          </Button>
          <IconButton icon={IdCard} label="Carteirinha" onClick={() => navigate(`/pessoas/carteirinhas?ids=${member.id}`)} />
          <IconButton
            icon={member.archivedAt ? RotateCcw : Archive}
            label={member.archivedAt ? "Restaurar ficha" : "Arquivar ficha"}
            onClick={() => setArchiveOpen(true)}
          />
        </div>
      )}

      <input ref={cameraRef} type="file" accept="image/*" capture="user" className="hidden" onChange={onPick} />
      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={onPick} />

      <SideSheetForm<StatusValues, StatusValues>
        open={statusOpen}
        onOpenChange={setStatusOpen}
        title="Mudar situação"
        description="Fica registrado na linha do tempo."
        schema={statusSchema}
        defaultValues={{ status: "", reason: "", date: "" }}
        onSubmit={(v) =>
          membersApi.changeStatus(member.id, {
            status: v.status as MemberStatus,
            reason: v.reason.trim() || null,
            date: v.date || null,
          })
        }
        onSuccess={() => {
          void refresh();
          toast.success("Situação atualizada.");
        }}
      >
        {(form) => (
          <>
            <FormRow control={form.control} name="status" label="Nova situação">
              {(field) => (
                <SelectField
                  value={field.value}
                  onChange={field.onChange}
                  options={STATUS_OPTIONS.filter((o) => o.value !== member.status)}
                  placeholder="Escolher"
                />
              )}
            </FormRow>
            <FormRow control={form.control} name="date" label="Data" description="Em branco = hoje.">
              {(field) => <DateField {...field} className="w-full" />}
            </FormRow>
            <FormRow control={form.control} name="reason" label="Motivo (opcional)">
              {(field) => <Input {...field} />}
            </FormRow>
            <p className="text-xs text-muted-foreground">
              Ao virar membro, a matrícula é gerada e a data de admissão é preenchida, se estiver vazia.
            </p>
          </>
        )}
      </SideSheetForm>

      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title={member.archivedAt ? "Restaurar esta ficha?" : "Arquivar esta ficha?"}
        description={
          member.archivedAt
            ? "A pessoa volta para as listas."
            : "A pessoa some das listas e dos seletores, mas nada é apagado. Dá para restaurar depois."
        }
        confirmLabel={member.archivedAt ? "Restaurar" : "Arquivar"}
        destructive={!member.archivedAt}
        onConfirm={async () => {
          await (member.archivedAt ? membersApi.restore(member.id) : membersApi.archive(member.id));
          await refresh();
          toast.success(member.archivedAt ? "Ficha restaurada." : "Ficha arquivada.");
        }}
      />
    </div>
  );

  function PhotoButtons() {
    return (
      <span className="inline-flex">
        <IconButton icon={Camera} label="Tirar foto" disabled={photo.isPending} onClick={() => cameraRef.current?.click()} />
        <IconButton icon={ImagePlus} label="Escolher arquivo" disabled={photo.isPending} onClick={() => fileRef.current?.click()} />
        {member.photoUrl && (
          <IconButton icon={ImageOff} label="Remover foto" disabled={removePhoto.isPending} onClick={() => removePhoto.mutate()} />
        )}
      </span>
    );
  }
}
