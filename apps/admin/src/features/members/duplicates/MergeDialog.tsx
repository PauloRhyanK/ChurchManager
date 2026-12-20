import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getApiErrorMessage } from "@/lib/api";
import { formatCpf, formatDate, formatPhone } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useMemberOptions } from "../shared/use-member-options";
import { duplicatesApi } from "./duplicates-api";

const LABELS: Record<string, string> = {
  fullName: "Nome completo", socialName: "Nome social", cpf: "CPF", rg: "RG", birthDate: "Nascimento", sex: "Sexo",
  maritalStatus: "Estado civil", weddingDate: "Casamento", email: "E-mail", phone: "Telefone", phoneIsWhatsapp: "Telefone é WhatsApp",
  zipCode: "CEP", street: "Rua", streetNumber: "Número", complement: "Complemento", district: "Bairro", city: "Cidade",
  state: "UF", branchId: "Filial", titleId: "Cargo", status: "Situação", conversionDate: "Conversão", waterBaptismDate: "Batismo nas águas",
  waterBaptismChurch: "Igreja do batismo", holySpiritBaptismDate: "Batismo no Espírito", membershipDate: "Membresia",
  admissionType: "Admissão", originChurch: "Igreja de origem", occupation: "Profissão", education: "Escolaridade",
  howFoundChurch: "Como conheceu", adminNotes: "Observações restritas", photoKey: "Foto", legacyUserId: "Usuário do site",
};
const STATUS: Record<string, string> = { VISITOR: "Visitante", ATTENDEE: "Congregado", MEMBER: "Membro", INACTIVE: "Inativo", REMOVED: "Desligado", DECEASED: "Falecido" };
const SEX: Record<string, string> = { MALE: "Masculino", FEMALE: "Feminino" };
const LINK_LABELS: Record<string, string> = {
  relationships: "vínculos de família", ministries: "ministérios", timeline: "registros na linha do tempo", consents: "consentimentos",
  payers: "pagadores", registrations: "inscrições em eventos", entries: "lançamentos",
};

export function MergeDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const options = useMemberOptions();
  const q = useQuery({ queryKey: ["members", "dup", id], queryFn: () => duplicatesApi.detail(id!), enabled: !!id });
  const [survivor, setSurvivor] = useState<"a" | "b">("a");
  const [pick, setPick] = useState<Record<string, "survivor" | "other">>({});
  const d = q.data;

  const show = (key: string, v: string | boolean | null): string => {
    if (v === null || v === undefined || v === "") return "—";
    if (typeof v === "boolean") return v ? "Sim" : "Não";
    if (key === "cpf") return formatCpf(v);
    if (key === "phone") return formatPhone(v);
    if (key === "status") return STATUS[v] ?? v;
    if (key === "sex") return SEX[v] ?? v;
    if (key === "branchId") return options.branches.find((b) => b.id === v)?.name ?? "Filial";
    if (key === "titleId") return options.titles.find((b) => b.id === v)?.name ?? "Cargo";
    if (/Date$/.test(key)) return formatDate(v);
    return v;
  };

  const rows = useMemo(() => {
    if (!d) return [];
    return Object.keys(LABELS).filter((k) => d.a.fields[k] !== d.b.fields[k] && (d.a.fields[k] != null || d.b.fields[k] != null));
  }, [d]);

  const merge = useMutation({
    mutationFn: () => {
      if (!d) throw new Error("sem dados");
      const sv = survivor === "a" ? d.a : d.b;
      // `pick` é relativo à ficha que fica: “other” = valor da outra ficha.
      return duplicatesApi.merge(d.id, { survivorId: sv.id, pick });
    },
    onSuccess: () => {
      toast.success("Fichas mescladas. A duplicada foi arquivada.");
      void qc.invalidateQueries({ queryKey: ["members"] });
      onClose();
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  /** Lado (a/b) escolhido para o campo, considerando quem fica. */
  const chosen = (k: string): "a" | "b" => {
    const other = survivor === "a" ? "b" : "a";
    if (!pick[k] && d && (d[survivor].fields[k] === null || d[survivor].fields[k] === "")) return other;
    return pick[k] === "other" ? other : survivor;
  };
  const choose = (k: string, side: "a" | "b") => setPick((p) => ({ ...p, [k]: side === survivor ? "survivor" : "other" }));


  const col = (side: "a" | "b") => (d ? d[side] : null);

  return (
    <Dialog open={!!id} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Mesclar fichas</DialogTitle>
          <DialogDescription>
            Escolha qual ficha continua e, linha a linha, o valor que fica. Família, ministérios, linha do tempo, consentimentos, pagadores, inscrições e lançamentos passam para a ficha que continua.
          </DialogDescription>
        </DialogHeader>
        {q.isLoading || !d ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin" aria-label="Carregando" /></div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              {(["a", "b"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => { setSurvivor(s); setPick({}); }}
                  className={cn("rounded-lg border p-3 text-left text-sm", survivor === s ? "border-primary bg-primary/5" : "hover:bg-muted")}
                >
                  <span className="block text-xs text-muted-foreground">{survivor === s ? "Ficha que continua" : "Será arquivada"}</span>
                  <span className="block truncate font-medium">{String(col(s)!.fields.fullName)}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {Object.entries(col(s)!.links).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${LINK_LABELS[k]}`).join(" · ") || "Sem vínculos"}
                  </span>
                </button>
              ))}
            </div>
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">As fichas têm os mesmos dados. É só mesclar.</p>
            ) : (
              <div className="divide-y rounded-md border">
                {rows.map((k) => (
                  <div key={k} className="grid grid-cols-[6.5rem_1fr_1fr] items-stretch gap-1 p-1 text-sm sm:grid-cols-[9rem_1fr_1fr]">
                    <span className="self-center px-1 text-xs text-muted-foreground">{LABELS[k]}</span>
                    {(["a", "b"] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        aria-pressed={chosen(k) === s}
                        onClick={() => choose(k, s)}
                        className={cn("min-w-0 break-words rounded px-2 py-1.5 text-left", chosen(k) === s ? "bg-primary/10 ring-1 ring-primary" : "hover:bg-muted")}
                      >
                        {show(k, col(s)!.fields[k])}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => merge.mutate()} disabled={!d || merge.isPending}>
            {merge.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />} Mesclar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
