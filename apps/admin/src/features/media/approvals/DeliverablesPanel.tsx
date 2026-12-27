import type { TaskDetail } from "../tasks/types";

/** Área "Entregas" do cartão. A etapa de aprovação troca este marcador pelas versões e decisões. */
export function DeliverablesPanel(_props: { task: TaskDetail }) {
  return (
    <section aria-label="Entregas" className="space-y-2">
      <h3 className="text-sm font-semibold">Entregas</h3>
      <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
        As versões e a aprovação chegam na próxima etapa.
      </p>
    </section>
  );
}
