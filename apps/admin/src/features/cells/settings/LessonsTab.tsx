import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, ExternalLink, FileText, Paperclip, Pencil, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ConfirmDialog, EmptyState, FormRow, IconButton, SideSheetForm, StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { getApiErrorMessage } from "@/lib/api";
import { cellsApi } from "../shared/cells-api";
import { cellKeys, type LessonItem } from "../shared/types";

const schema = z.object({
  title: z.string().trim().min(2, "Informe o título."),
  description: z.string(),
  linkUrl: z.string().refine((v) => v === "" || /^https?:\/\//i.test(v.trim()), "Use um link começando com http:// ou https://"),
  published: z.boolean(),
});
type Values = z.infer<typeof schema>;

export function LessonsTab({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: cellKeys.lessons, queryFn: cellsApi.lessons });
  const [sheet, setSheet] = useState<{ lesson?: LessonItem } | null>(null);
  const [removing, setRemoving] = useState<LessonItem | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadFor, setUploadFor] = useState<string | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: cellKeys.all });
  const upload = useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => cellsApi.uploadLessonFile(id, file),
    onSuccess: () => {
      refresh();
      toast.success("Arquivo anexado.");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  if (q.isLoading) return <Skeleton className="h-48 w-full" />;
  const items = q.data?.items ?? [];
  const lesson = sheet?.lesson;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">As lições publicadas aparecem no campo “Lição da igreja” ao lançar a frequência.</p>
        {canEdit && (
          <Button className="gap-2" onClick={() => setSheet({})}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nova lição
          </Button>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && uploadFor) upload.mutate({ id: uploadFor, file });
          e.target.value = "";
        }}
      />
      {items.length === 0 ? (
        <EmptyState title="Nenhuma lição cadastrada" description="Cadastre o material da semana para as células." icon={BookOpen} compact />
      ) : (
        <ul className="divide-y rounded-xl border px-3">
          {items.map((l) => (
            <li key={l.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{l.title}</p>
                {l.description && <p className="truncate text-xs text-muted-foreground">{l.description}</p>}
              </div>
              {!l.published && <StatusBadge label="Rascunho" tone="neutral" />}
              {l.fileUrl && (
                <a href={l.fileUrl} target="_blank" rel="noreferrer" title={l.fileName ?? "Arquivo"} aria-label="Abrir arquivo" className="text-muted-foreground hover:text-foreground">
                  <FileText className="h-4 w-4" aria-hidden="true" />
                </a>
              )}
              {l.linkUrl && (
                <a href={l.linkUrl} target="_blank" rel="noreferrer" title="Abrir link" aria-label="Abrir link" className="text-muted-foreground hover:text-foreground">
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              )}
              {canEdit && (
                <span className="flex shrink-0">
                  <IconButton
                    icon={Paperclip}
                    label="Anexar arquivo (PDF ou imagem)"
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                      setUploadFor(l.id);
                      fileRef.current?.click();
                    }}
                  />
                  <IconButton icon={Pencil} label="Editar" variant="ghost" size="icon" onClick={() => setSheet({ lesson: l })} />
                  <IconButton icon={Trash2} label="Excluir" variant="ghost" size="icon" onClick={() => setRemoving(l)} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      <SideSheetForm<Values, Values>
        open={!!sheet}
        onOpenChange={(o) => !o && setSheet(null)}
        title={lesson ? "Editar lição" : "Nova lição"}
        schema={schema}
        defaultValues={{
          title: lesson?.title ?? "",
          description: lesson?.description ?? "",
          linkUrl: lesson?.linkUrl ?? "",
          published: lesson?.published ?? true,
        }}
        onSubmit={(v) => {
          const body = {
            title: v.title.trim(),
            description: v.description.trim() || null,
            linkUrl: v.linkUrl.trim() || null,
            published: v.published,
          };
          return lesson ? cellsApi.updateLesson(lesson.id, body) : cellsApi.createLesson(body);
        }}
        onSuccess={() => {
          refresh();
          toast.success("Lição salva.");
        }}
      >
        {(form) => (
          <>
            <FormRow control={form.control} name="title" label="Título">
              {(field) => <Input autoFocus autoComplete="off" {...field} />}
            </FormRow>
            <FormRow control={form.control} name="description" label="Descrição">
              {(field) => <Textarea rows={3} {...field} />}
            </FormRow>
            <FormRow control={form.control} name="linkUrl" label="Link" description="Vídeo, texto ou pasta com o material. O arquivo se anexa pela lista.">
              {(field) => <Input inputMode="url" placeholder="https://" {...field} />}
            </FormRow>
            <FormRow control={form.control} name="published" label="Publicada">
              {(field) => <Switch checked={field.value} onCheckedChange={field.onChange} />}
            </FormRow>
          </>
        )}
      </SideSheetForm>

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Excluir “${removing?.title ?? ""}”?`}
        description="As reuniões já lançadas com esta lição ficam sem o título dela."
        confirmLabel="Excluir"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          await cellsApi.deleteLesson(removing.id);
          refresh();
          toast.success("Lição excluída.");
        }}
      />
    </div>
  );
}
