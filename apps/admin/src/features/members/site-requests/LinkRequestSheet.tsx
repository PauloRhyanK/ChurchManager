import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, CircleSlash, Loader2, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { getApiErrorMessage } from "@/lib/api";
import { formatCpf, formatDate, formatPhone } from "@/lib/format";
import { cn } from "@/lib/utils";
import { MemberSelect } from "../shared/MemberSelect";
import { memberKeys } from "../shared/types";
import { SelectField } from "../shared/SelectField";
import { siteRequestKeys, siteRequestsApi, type LinkCandidate, type LinkRequestDetail, type VerifiedBy } from "./api";

const REASON = { CPF: "Mesmo CPF", EMAIL: "Mesmo e-mail", NAME_BIRTH: "Mesmo nome e nascimento", CHOSEN: "Escolhida por você" } as const;
const COMPARE = {
  EQUAL: { icon: Check, text: "Igual", className: "text-emerald-700 dark:text-emerald-400" },
  DIFFERENT: { icon: X, text: "Diferente", className: "text-destructive" },
  EMPTY: { icon: CircleSlash, text: "Vazio na ficha", className: "text-muted-foreground" },
} as const;

/** Os quatro dados do pedido ao lado dos da ficha, com o resultado escrito (não só a cor). */
function Comparison({ declared, candidate }: { declared: NonNullable<LinkRequestDetail["declared"]>; candidate: LinkCandidate }) {
  const { member: m, compare: c } = candidate;
  const rows = [
    { label: "Nome", asked: declared.fullName, current: m.fullName, result: c.name },
    { label: "CPF", asked: formatCpf(declared.cpf), current: m.cpf && formatCpf(m.cpf), result: c.cpf },
    { label: "Nascimento", asked: formatDate(declared.birthDate), current: m.birthDate && formatDate(m.birthDate), result: c.birthDate },
    { label: "E-mail", asked: declared.accountEmail, current: m.email, result: c.email },
  ];
  return (
    <dl className="divide-y text-sm">
      {rows.map((r) => {
        const { icon: Icon, text, className } = COMPARE[r.result];
        return (
          <div key={r.label} className="py-2">
            <dt className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              {r.label}
              <span className={cn("inline-flex items-center gap-1", className)}>
                <Icon className="h-3.5 w-3.5" aria-hidden="true" /> {text}
              </span>
            </dt>
            <dd className="grid gap-x-3 sm:grid-cols-2">
              <span className="min-w-0 break-words"><span className="text-xs text-muted-foreground">Pedido: </span>{r.asked}</span>
              <span className="min-w-0 break-words"><span className="text-xs text-muted-foreground">Ficha: </span>{r.current || "—"}</span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** Conferência de um pedido de ligação: escolher a ficha, dizer como conferiu e aprovar, ou recusar com motivo. */
export function LinkRequestSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader className="pr-8 text-left">
          <SheetTitle>Pedido de ligação de conta</SheetTitle>
          <SheetDescription>Confira se quem pediu é mesmo a pessoa da ficha. Aprovar mostra a ela os dados e as contribuições.</SheetDescription>
        </SheetHeader>
        {/* A chave zera as escolhas ao trocar de pedido. */}
        {id && <Review key={id} id={id} onClose={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

function Review({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [searched, setSearched] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [verifiedBy, setVerifiedBy] = useState("");
  const [note, setNote] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const q = useQuery({ queryKey: siteRequestKeys.link(id, searched), queryFn: () => siteRequestsApi.link(id, searched), retry: false });

  const done = (text: string) => {
    toast.success(text);
    void qc.invalidateQueries({ queryKey: memberKeys.all });
    onClose();
  };
  // O pedido ou a ficha pode ter mudado com outra pessoa da equipe: mostra o estado atual.
  const failed = () => void qc.invalidateQueries({ queryKey: siteRequestKeys.all });
  const approve = useMutation({
    mutationFn: (memberId: string) => siteRequestsApi.approveLink(id, { memberId, verifiedBy: verifiedBy as VerifiedBy, note: note.trim() || null }),
    onSuccess: () => done("Conta ligada. A pessoa foi avisada por e-mail."),
    onError: failed,
  });
  const reject = useMutation({
    mutationFn: () => siteRequestsApi.rejectLink(id, reason.trim()),
    onSuccess: () => done("Pedido recusado. A pessoa foi avisada por e-mail."),
    onError: failed,
  });

  if (q.isLoading) return <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin" aria-label="Carregando" /></div>;
  if (!q.data) return <p role="alert" className="py-6 text-sm text-destructive">{getApiErrorMessage(q.error)}</p>;
  const { declared, candidates, tooManyAttempts } = q.data;
  if (!declared) return <p className="py-6 text-sm text-muted-foreground">Este pedido já foi decidido.</p>;

  const candidate = candidates.find((c) => c.member.id === picked);
  const methods = [
    { value: "IN_PERSON", label: "Pessoalmente" },
    ...(candidate?.phoneCheckAllowed ? [{ value: "PHONE", label: "Liguei para o telefone que já estava na ficha" }] : []),
    { value: "DOCUMENT", label: "Documento com foto" },
  ];
  const ready = !!candidate && candidate.blockers.length === 0 && methods.some((m) => m.value === verifiedBy);
  const pending = approve.isPending || reject.isPending;
  const error = approve.error ?? reject.error;
  const pick = (memberId: string) => {
    setPicked(memberId);
    setVerifiedBy("");
    approve.reset();
  };

  return (
    <div className="space-y-5 py-4">
      <p className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
        <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-amber-600" aria-hidden="true" />
        <span>
          Não use o e-mail nem outro contato informado no pedido para conferir: foi quem pediu que escreveu.
          {tooManyAttempts && " Este CPF teve muitas tentativas nas últimas 24 horas. Redobre o cuidado."}
        </span>
      </p>

      <section className="space-y-2" aria-label="Dados informados">
        <h3 className="text-sm font-semibold">Dados informados</h3>
        <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Nome</dt><dd className="min-w-0 break-words">{declared.fullName}</dd>
          <dt className="text-muted-foreground">CPF</dt><dd>{formatCpf(declared.cpf)}</dd>
          <dt className="text-muted-foreground">Nascimento</dt><dd>{formatDate(declared.birthDate)}</dd>
          <dt className="text-muted-foreground">E-mail da conta</dt><dd className="min-w-0 break-words">{declared.accountEmail}</dd>
        </dl>
      </section>

      <section className="space-y-2" aria-label="Fichas possíveis">
        <h3 className="text-sm font-semibold">De quem é a conta?</h3>
        {candidates.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma ficha parecida. Busque pelo nome abaixo ou cadastre a pessoa antes.</p>}
        {candidates.map((c) => {
          const on = c.member.id === picked;
          return (
            <article key={c.member.id} className={cn("rounded-lg border p-3", on && "border-primary ring-1 ring-primary")}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link to={`/pessoas/${c.member.id}`} target="_blank" className="block break-words text-sm font-medium hover:underline">{c.member.fullName}</Link>
                  <span className="mt-1 flex flex-wrap gap-1">{c.reasons.map((r) => <StatusBadge key={r} label={REASON[r]} tone="neutral" />)}</span>
                </div>
                <Button size="sm" variant={on ? "default" : "outline"} aria-pressed={on} aria-label={`Escolher a ficha de ${c.member.fullName}`} disabled={c.blockers.length > 0 || pending} onClick={() => pick(c.member.id)}>
                  {on ? "Escolhida" : "Escolher"}
                </Button>
              </div>
              {c.blockers.length > 0 && (
                <ul className="mt-2 space-y-1 text-sm text-destructive">{c.blockers.map((b) => <li key={b.code}>{b.message}</li>)}</ul>
              )}
              <Comparison declared={declared} candidate={c} />
            </article>
          );
        })}
        <div className="space-y-1">
          <Label htmlFor="site-link-member">Outra ficha</Label>
          <MemberSelect
            id="site-link-member"
            value={searched}
            onChange={(memberId) => {
              setSearched(memberId);
              setPicked(null);
              setVerifiedBy("");
            }}
            placeholder="Buscar pelo nome"
            disabled={pending}
          />
        </div>
      </section>

      {candidate && !rejecting && (
        <section className="space-y-3" aria-label="Conferência">
          <div className="space-y-1">
            <Label htmlFor="site-link-verified">Como você conferiu que é a pessoa?</Label>
            <SelectField key={candidate.member.id} id="site-link-verified" value={verifiedBy} onChange={setVerifiedBy} options={methods} disabled={pending} />
            <p className="text-xs text-muted-foreground">
              {candidate.phoneCheckAllowed
                ? `Telefone da ficha: ${formatPhone(candidate.member.phone)}`
                : "O telefone desta ficha não serve de conferência: está vazio, veio de um pagador ou foi trocado pelo site."}
            </p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="site-link-note">Observação (opcional)</Label>
            <Textarea id="site-link-note" rows={2} maxLength={255} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </section>
      )}

      {rejecting && (
        <section className="space-y-1" aria-label="Recusa">
          <Label htmlFor="site-link-reason">Motivo da recusa</Label>
          <Textarea id="site-link-reason" rows={3} maxLength={255} value={reason} onChange={(e) => setReason(e.target.value)} />
          <p className="text-xs text-muted-foreground">Só a equipe vê o motivo. A pessoa recebe um aviso para procurar a secretaria.</p>
        </section>
      )}

      {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{getApiErrorMessage(error)}</p>}

      <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
        {rejecting ? (
          <>
            <Button variant="outline" disabled={pending} onClick={() => setRejecting(false)}>Voltar</Button>
            <Button variant="destructive" disabled={pending || reason.trim().length < 2} onClick={() => reject.mutate()}>Recusar pedido</Button>
          </>
        ) : (
          <>
            <Button variant="outline" disabled={pending} onClick={() => setRejecting(true)}>Recusar</Button>
            <Button disabled={!ready || pending} onClick={() => candidate && approve.mutate(candidate.member.id)}>
              {approve.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />} Aprovar e ligar
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
