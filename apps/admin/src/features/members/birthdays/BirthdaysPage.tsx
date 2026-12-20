import { useQuery } from "@tanstack/react-query";
import { Cake, Droplets, Heart, MessageCircle } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState, EntityTabs, IconButton, PageShell, PersonAvatar } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { formatPhone } from "@/lib/format";
import { reportsApi, type BirthdayItem } from "../reports/reports-api";

type Kind = "BIRTH" | "WEDDING" | "BAPTISM";
type Period = "today" | "week" | "month";
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const DEFAULT_MSG: Record<Kind, string> = {
  BIRTH: "Olá, {nome}! A igreja deseja um feliz aniversário, com muita saúde e a graça de Deus. 🎂",
  WEDDING: "Olá, {nome}! Parabéns pelos {anos} anos de casamento! Que Deus siga abençoando a família. 💍",
  BAPTISM: "Olá, {nome}! Hoje celebramos {anos} anos do seu batismo. Que Deus continue guiando seus passos. 🙏",
};
const KEY = "members.birthdays.msg.";

function waLink(phone: string, text: string) {
  const d = phone.replace(/\D/g, "");
  return `https://wa.me/${d.startsWith("55") && d.length > 11 ? d : `55${d}`}?text=${encodeURIComponent(text)}`;
}

function List({ kind, period, month }: { kind: Kind; period: Period; month: number }) {
  const [target, setTarget] = useState<BirthdayItem | null>(null);
  const [tpl, setTpl] = useState(() => localStorage.getItem(KEY + kind) ?? DEFAULT_MSG[kind]);
  const q = useQuery({ queryKey: ["members", "birthdays", kind, period, month], queryFn: () => reportsApi.birthdays({ kind, period, month }) });
  const items = q.data?.items ?? [];
  const render = (m: BirthdayItem) => tpl.split("{nome}").join(m.name.split(" ")[0]).split("{anos}").join(String(m.years));
  const when = (m: BirthdayItem) =>
    m.daysUntil === 0 ? "Hoje" : m.daysUntil === 1 ? "Amanhã" : `${String(m.day).padStart(2, "0")}/${String(m.month).padStart(2, "0")}`;
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Carregando…</p>;
  if (!items.length) return <EmptyState icon={Cake} compact title="Ninguém neste período" />;
  const unit = kind === "BIRTH" ? "anos" : "anos";
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((m) => (
          <Card key={m.id} className="border-0 shadow-sm">
            <CardContent className="flex items-center gap-3 p-4">
              <PersonAvatar name={m.name} photoUrl={m.photoUrl} size="md" />
              <div className="min-w-0 flex-1">
                <Link to={`/pessoas/${m.id}`} className="block truncate text-sm font-medium hover:underline">{m.name}</Link>
                <p className="text-xs text-muted-foreground">
                  {when(m)} · {m.years} {unit}
                  {kind === "BIRTH" && m.daysUntil === 0 ? " hoje" : ""}
                </p>
                <p className="truncate text-xs text-muted-foreground">{m.phone ? formatPhone(m.phone) : "Sem telefone"}</p>
              </div>
              {m.phone && m.whatsapp && <IconButton icon={MessageCircle} label="Enviar mensagem no WhatsApp" onClick={() => setTarget(m)} />}
            </CardContent>
          </Card>
        ))}
      </div>
      <Dialog open={!!target} onOpenChange={(o) => !o && setTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mensagem para {target?.name}</DialogTitle>
            <DialogDescription>Use {"{nome}"} e {"{anos}"} no texto. A mensagem fica salva neste aparelho.</DialogDescription>
          </DialogHeader>
          <Textarea
            rows={5}
            value={tpl}
            onChange={(e) => {
              setTpl(e.target.value);
              localStorage.setItem(KEY + kind, e.target.value);
            }}
          />
          {target && <p className="rounded-md bg-muted p-2 text-sm">{render(target)}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setTarget(null)}>Fechar</Button>
            {target?.phone && (
              <Button asChild>
                <a href={waLink(target.phone, render(target))} target="_blank" rel="noopener noreferrer">Abrir no WhatsApp</a>
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** `/pessoas/aniversariantes`: nascimento, casamento e batismo, do dia, da semana e do mês. */
export default function BirthdaysPage() {
  const [period, setPeriod] = useState<Period>("week");
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const periodBar = (
    <div className="flex flex-wrap items-center gap-2">
      {([["today", "Hoje"], ["week", "Próximos 7 dias"], ["month", "Mês"]] as const).map(([v, l]) => (
        <Button key={v} size="sm" variant={period === v ? "default" : "outline"} onClick={() => setPeriod(v)}>{l}</Button>
      ))}
      {period === "month" && (
        <select aria-label="Mês" className="h-9 rounded-md border bg-background px-2 text-sm" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m[0].toUpperCase() + m.slice(1)}</option>)}
        </select>
      )}
    </div>
  );
  return (
    <PageShell title="Aniversariantes" description="Quem faz aniversário, de casamento ou de batismo." icon={Cake} back={{ to: "/pessoas", label: "Pessoas" }}>
      {periodBar}
      <EntityTabs
        tabs={[
          { value: "nascimento", label: "Nascimento", icon: Cake, content: <List kind="BIRTH" period={period} month={month} /> },
          { value: "casamento", label: "Casamento", icon: Heart, content: <List kind="WEDDING" period={period} month={month} /> },
          { value: "batismo", label: "Batismo", icon: Droplets, content: <List kind="BAPTISM" period={period} month={month} /> },
        ]}
      />
    </PageShell>
  );
}

