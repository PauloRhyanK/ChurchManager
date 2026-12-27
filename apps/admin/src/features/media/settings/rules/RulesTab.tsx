import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Pencil, Plus, Trash2, Workflow } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, EmptyState, IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { errorText } from "@/features/members/shared/helpers";
import { SortableList } from "@/features/worship/components/service/SortableList";
import { cn } from "@/lib/utils";
import { ruleKeys, rulesApi } from "./api";
import { EMPTY_FORM } from "./rule-form";
import { RuleFormSheet, type RuleDraft } from "./RuleFormSheet";
import { RuleRunsList } from "./RuleRunsList";
import { ruleSentence } from "./rule-sentence";
import { RULE_TEMPLATES } from "./rule-templates";
import type { Rule } from "./types";

/** Aba "Regras": cada regra em uma frase, na ordem em que rodam. */
export function RulesTab({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ruleKeys.list, queryFn: rulesApi.list });
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const [removing, setRemoving] = useState<Rule | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ruleKeys.list });
  const rules = q.data ?? [];

  const toggle = useMutation({
    mutationFn: (rule: Rule) => rulesApi.update(rule.id, { active: !rule.active }),
    onError: (e) => toast.error(errorText(e)),
    onSettled: () => refresh(),
  });
  const reorder = useMutation({
    mutationFn: (next: Rule[]) => rulesApi.reorder(next.map((r) => r.id)),
    // A linha fica onde foi solta, sem voltar enquanto a resposta não chega.
    onMutate: async (next) => {
      await qc.cancelQueries({ queryKey: ruleKeys.list });
      qc.setQueryData(ruleKeys.list, next);
    },
    onError: (e) => toast.error(errorText(e)),
    onSettled: () => refresh(),
  });

  if (q.isLoading) return <Skeleton className="h-40 rounded-xl" />;
  if (q.isError && !q.data) {
    return (
      <EmptyState
        icon={AlertTriangle}
        title={errorText(q.error)}
        action={
          <Button variant="outline" onClick={() => void q.refetch()}>
            Tentar novamente
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        {canEdit && (
          <div className="flex justify-end">
            <Button size="sm" className="gap-2" onClick={() => setDraft({ values: EMPTY_FORM })}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Nova regra
            </Button>
          </div>
        )}
        {rules.length === 0 ? (
          <NoRules canEdit={canEdit} onUse={setDraft} />
        ) : (
          <SortableList
            items={rules.map((rule) => ({ key: rule.id, rule }))}
            disabled={!canEdit || reorder.isPending}
            labelOf={({ rule }) => rule.name}
            onReorder={(items) => reorder.mutate(items.map((i) => i.rule))}
            renderItem={({ rule }) => (
              <>
                <div className="min-w-0 flex-1">
                  <p className={cn("text-sm", !rule.active && "text-muted-foreground")}>
                    {ruleSentence(rule).map((p, i) => (p.strong ? <strong key={i}>{p.text}</strong> : p.text))}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {rule.name}
                    {!canEdit && !rule.active && " · desligada"}
                  </p>
                  {rule.disabledReason && (
                    <p className="mt-1 flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-none" aria-hidden="true" />
                      Desligada pelo sistema: {rule.disabledReason}
                    </p>
                  )}
                </div>
                {canEdit && (
                  <div className="flex flex-none flex-col items-center sm:flex-row sm:gap-1">
                    <Switch
                      checked={rule.active}
                      disabled={toggle.isPending}
                      onCheckedChange={() => toggle.mutate(rule)}
                      aria-label={`Ligar ${rule.name}`}
                    />
                    <IconButton icon={Pencil} label={`Editar ${rule.name}`} onClick={() => setDraft({ rule })} />
                    <IconButton icon={Trash2} label={`Apagar ${rule.name}`} onClick={() => setRemoving(rule)} />
                  </div>
                )}
              </>
            )}
          />
        )}
      </div>

      <RuleRunsList />

      <RuleFormSheet
        draft={draft}
        onClose={() => setDraft(null)}
        onSaved={() => {
          void refresh();
          toast.success("Regra salva.");
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Apagar “${removing?.name}”?`}
        description="Esta ação não tem volta. Para só parar a regra, desligue."
        confirmLabel="Apagar"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          await rulesApi.remove(removing.id);
          await qc.invalidateQueries({ queryKey: ["media", "rules"] });
          toast.success("Regra apagada.");
        }}
      />
    </div>
  );
}

function NoRules({ canEdit, onUse }: { canEdit: boolean; onUse: (draft: RuleDraft) => void }) {
  return (
    <div className="rounded-xl border border-dashed bg-card pb-4">
      <EmptyState compact icon={Workflow} title="Nenhuma regra ainda" description={canEdit ? "Comece por um modelo e ajuste antes de salvar." : undefined} />
      {canEdit && (
        <ul className="mx-auto max-w-2xl space-y-2 px-4">
          {RULE_TEMPLATES.map((values) => (
            <li key={values.name} className="flex items-center gap-3 rounded-lg border p-3">
              <span className="min-w-0 flex-1 text-sm">{values.name}</span>
              <Button size="sm" variant="outline" aria-label={`Usar este: ${values.name}`} onClick={() => onUse({ values })}>
                Usar este
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
