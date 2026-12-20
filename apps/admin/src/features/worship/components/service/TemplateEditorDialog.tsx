import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  fetchPonteCatalog,
  type MomentKind,
  type PonteAction,
  type ServiceTemplate,
  type TemplateBody,
  type TemplateMoment,
} from "../../api/worship-api";
import { actionsError, presentationActions } from "../../lib/actions";
import { formatMinutes, momentTimes } from "../../lib/schedule";
import { ActionChips } from "./actions/ActionChips";
import { MomentActionsPanel } from "./actions/MomentActionsPanel";
import { MomentsEditor, type EditorMoment } from "./MomentsEditor";

interface LocalMoment {
  /** Chave só desta tela (para arrastar); o modelo guarda a lista sem ids. */
  key: string;
  name: string;
  kind: MomentKind;
  durationMinutes: number;
  /** undefined: a API não mandou (antiga) e o corpo não leva o campo. */
  actions?: PonteAction[] | null;
}

interface TemplateEditorDialogProps {
  open: boolean;
  /** Modelo a editar, ou o ponto de partida de um novo (id null). */
  template: ServiceTemplate | null;
  /** true: grava um modelo novo, mesmo que `template` tenha vindo preenchido (o padrão embutido). */
  creating: boolean;
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (body: TemplateBody) => void;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const newKey = () => globalThis.crypto.randomUUID();

/** Criar ou editar um modelo de culto: nome, horário de início, a lista de momentos e o que cada um faz na Ponte. */
export function TemplateEditorDialog({ open, template, creating, saving, onOpenChange, onSave }: TemplateEditorDialogProps) {
  const [name, setName] = useState("");
  const [startTime, setStartTime] = useState("19:00");
  const [moments, setMoments] = useState<LocalMoment[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const catalogQuery = useQuery({ queryKey: ["worship", "ponte", "catalog"], queryFn: fetchPonteCatalog, enabled: open });
  const catalog = catalogQuery.data ?? (catalogQuery.isError ? { catalog: null, version: null, updatedAt: null } : undefined);
  const cat = catalog?.catalog ?? null;

  useEffect(() => {
    if (!open || !template) return;
    setName(template.name);
    setStartTime(template.startTime);
    setSelectedKey(null);
    setMoments(
      template.moments.map((m) => ({
        key: newKey(),
        name: m.name,
        kind: m.kind,
        durationMinutes: m.durationMinutes,
        ...(m.actions !== undefined ? { actions: m.actions } : {}),
      })),
    );
  }, [open, template]);

  const times = useMemo(() => momentTimes(TIME_RE.test(startTime) ? startTime : "00:00", moments), [startTime, moments]);
  const rows: EditorMoment[] = moments.map((m, i) => ({
    id: m.key,
    name: m.name,
    kind: m.kind,
    durationMinutes: m.durationMinutes,
    effectiveMinutes: m.durationMinutes,
    startsAt: times.startsAt[i],
  }));
  const byKey = new Map(moments.map((m) => [m.key, m]));
  const actionsProblem =
    moments
      .map((m) => {
        const error = actionsError(m.actions ?? null);
        return error ? `${m.name}: ${error}` : null;
      })
      .find(Boolean) ?? null;
  const valid = name.trim().length > 0 && TIME_RE.test(startTime) && moments.length > 0 && !actionsProblem;
  const setActions = (key: string, actions: PonteAction[] | null) =>
    setMoments((list) => list.map((m) => (m.key === key ? { ...m, actions } : m)));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <TooltipProvider delayDuration={200}>
          <DialogHeader>
            <DialogTitle>{creating ? "Novo modelo de culto" : "Editar modelo de culto"}</DialogTitle>
            <DialogDescription>
              O modelo é o ponto de partida de um culto novo. Editar um modelo não muda os cultos já criados a partir dele.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!valid) return;
              onSave({
                name: name.trim(),
                startTime,
                moments: moments.map((m) => {
                  const item: TemplateMoment = { name: m.name, kind: m.kind, durationMinutes: m.durationMinutes };
                  if (m.actions !== undefined) item.actions = m.actions;
                  return item;
                }),
              });
            }}
          >
            <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="modelo-nome">Nome do modelo</Label>
                <Input id="modelo-nome" value={name} maxLength={120} placeholder="Domingo à noite" onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="modelo-hora">Início do culto</Label>
                <Input id="modelo-hora" type="time" required value={startTime} onChange={(e) => setStartTime(e.target.value)} />
              </div>
            </div>

            <MomentsEditor
              moments={rows}
              canEdit
              showKind
              emptyText="O modelo precisa de pelo menos um momento."
              footer={`${moments.length} ${moments.length === 1 ? "momento" : "momentos"} · ${formatMinutes(times.totalMinutes)} · termina às ${times.endsAt}`}
              onSave={(next) =>
                setMoments(
                  next.map((m) => {
                    const before = m.id ? byKey.get(m.id) : undefined;
                    return {
                      key: m.id ?? newKey(),
                      name: m.name,
                      kind: m.kind,
                      durationMinutes: m.durationMinutes,
                      ...(before && before.actions !== undefined ? { actions: before.actions } : {}),
                    };
                  }),
                )
              }
              selectedId={selectedKey}
              onSelect={setSelectedKey}
              rowBelow={(row) => <ActionChips actions={byKey.get(row.id)?.actions ?? null} catalog={cat} />}
              rowDetail={(row) => {
                const m = byKey.get(row.id);
                if (!m || row.id !== selectedKey) return null;
                return (
                  <MomentActionsPanel
                    key={m.key}
                    name={m.name}
                    actions={m.actions ?? null}
                    catalog={catalog}
                    canEdit
                    onChange={(next) => setActions(m.key, next)}
                    onClose={() => setSelectedKey(null)}
                    className="mt-2 cursor-auto"
                  />
                );
              }}
              onAddPresentation={() => {
                const key = newKey();
                setMoments((list) => [
                  ...list,
                  { key, name: "Apresentação", kind: "PRESENTATION", durationMinutes: 10, actions: presentationActions(cat) },
                ]);
                setSelectedKey(key);
              }}
            />
            <p className="text-[13px] text-muted-foreground">
              Momentos "Antes do culto" no começo da lista contam para trás a partir do início. O momento do tipo Louvor
              recebe as músicas, e o do tipo Palavra recebe a palavra do pregador. Toque num momento para escolher o que
              ele faz na Ponte.
            </p>
            {actionsProblem && <p className="text-sm text-destructive">{actionsProblem}</p>}

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={!valid || saving}>
                {creating ? "Criar modelo" : "Salvar modelo"}
              </Button>
            </DialogFooter>
          </form>
        </TooltipProvider>
      </DialogContent>
    </Dialog>
  );
}
