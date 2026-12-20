import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { History, MessageSquarePlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { DateField, EmptyState, FormRow, SideSheetForm } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatDate } from "@/lib/format";
import { nn } from "../shared/helpers";
import { membersApi } from "../shared/members-api";
import { TIMELINE_ICON_KIND, memberKeys } from "../shared/types";

const schema = z.object({ title: z.string().trim().min(1, "Escreva um título."), description: z.string(), date: z.string() });
type Values = z.infer<typeof schema>;

export function TimelineTab({ memberId, canEdit }: { memberId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const q = useInfiniteQuery({
    queryKey: memberKeys.timeline(memberId),
    queryFn: ({ pageParam }) => membersApi.timeline(memberId, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.limit < last.total ? last.page + 1 : undefined),
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" className="gap-2" onClick={() => setAdding(true)}>
            <MessageSquarePlus className="h-4 w-4" aria-hidden="true" /> Anotação
          </Button>
        </div>
      )}
      {q.isError ? (
        <EmptyState title="Não foi possível carregar" action={<Button size="sm" onClick={() => q.refetch()}>Tentar de novo</Button>} compact />
      ) : !q.isLoading && items.length === 0 ? (
        <EmptyState icon={History} title="Nada registrado ainda" compact />
      ) : (
        <ol className="relative space-y-4 border-l pl-5">
          {items.map((e) => (
            <li key={e.id} className="relative">
              <span className="absolute -left-[1.6rem] top-1.5 h-2.5 w-2.5 rounded-full bg-primary" aria-hidden="true" />
              <p className="text-xs text-muted-foreground">
                {formatDate(e.occurredAt)} · {TIMELINE_ICON_KIND[e.kind] ?? e.kind}
                {e.createdByName ? ` · ${e.createdByName}` : ""}
              </p>
              <p className="font-medium">{e.title}</p>
              {e.description && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{e.description}</p>}
            </li>
          ))}
        </ol>
      )}
      {q.hasNextPage && (
        <div className="text-center">
          <Button variant="ghost" size="sm" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
            {q.isFetchingNextPage ? "Carregando…" : "Mostrar mais antigos"}
          </Button>
        </div>
      )}

      <SideSheetForm<Values, Values>
        open={adding}
        onOpenChange={setAdding}
        title="Nova anotação"
        schema={schema}
        defaultValues={{ title: "", description: "", date: "" }}
        onSubmit={(v) => membersApi.addNote(memberId, { title: v.title.trim(), description: nn(v.description), date: v.date || null })}
        onSuccess={() => {
          void qc.invalidateQueries({ queryKey: memberKeys.timeline(memberId) });
          toast.success("Anotação registrada.");
        }}
      >
        {(form) => (
          <>
            <FormRow control={form.control} name="title" label="Título">
              {(f) => <Input {...f} />}
            </FormRow>
            <FormRow control={form.control} name="description" label="Detalhes">
              {(f) => <Textarea rows={5} {...f} />}
            </FormRow>
            <FormRow control={form.control} name="date" label="Data" description="Em branco = hoje.">
              {(f) => <DateField {...f} className="w-full" />}
            </FormRow>
          </>
        )}
      </SideSheetForm>
    </div>
  );
}
