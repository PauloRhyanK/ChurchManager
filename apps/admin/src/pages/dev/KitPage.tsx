import { AxiosError, type AxiosResponse } from "axios";
import {
  ArrowDownCircle,
  ArrowUpCircle,
  CheckCircle2,
  Clock,
  Construction,
  Edit,
  FileText,
  HandCoins,
  Heart,
  LayoutTemplate,
  Plus,
  Trash2,
  Users,
  Wallet,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { z } from "zod";
import {
  CHART_GRID,
  CHART_SERIES,
  ChartCard,
  ConfirmDialog,
  CpfField,
  DataTable,
  DateField,
  EmptyState,
  EntityTabs,
  ExportMenu,
  FilterBar,
  FormRow,
  IconButton,
  MoneyInput,
  PageShell,
  PersonAvatar,
  PhoneField,
  ReportPage,
  SideSheetForm,
  StatGrid,
  StatusBadge,
  statusProps,
  usePagedQuery,
  type DataTableColumn,
  type Paged,
  type PagedParams,
  type ReportColumn,
  type StatusMap,
} from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { exportTable } from "@/lib/export";
import {
  formatCents,
  formatCpf,
  formatDate,
  formatPhone,
  isValidCpf,
  monthRange,
  parseMoneyToCents,
} from "@/lib/format";

/* ------------------------------------------------------------------ dados de exemplo */

type DemoStatus = "MEMBER" | "VISITOR" | "INACTIVE";

interface DemoPerson {
  id: string;
  name: string;
  status: DemoStatus;
  cpf: string;
  phone: string;
  birthDate: string;
  joinedAt: string;
  givingCents: number;
}

const STATUS: StatusMap<DemoStatus> = {
  MEMBER: { label: "Membro", tone: "success", icon: CheckCircle2 },
  VISITOR: { label: "Visitante", tone: "info", icon: Clock },
  INACTIVE: { label: "Inativo", tone: "neutral", icon: XCircle },
};

const FIRST = [
  "Ana",
  "Bruno",
  "Carla",
  "Daniel",
  "Elisa",
  "Fábio",
  "Gabriela",
  "Henrique",
  "Isabela",
  "João",
  "Larissa",
  "Marcos",
];
const LAST = ["Souza", "Oliveira", "Santos", "Lima", "Pereira", "Costa", "Almeida", "Ribeiro"];
const STATUSES: DemoStatus[] = ["MEMBER", "MEMBER", "VISITOR", "MEMBER", "INACTIVE"];

const PEOPLE: DemoPerson[] = Array.from({ length: 57 }, (_, i) => ({
  id: `p${i + 1}`,
  name: `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]}`,
  status: STATUSES[i % STATUSES.length],
  cpf: String(10000000000 + i * 7919131).slice(0, 11),
  phone: `119${String(80000000 + i * 12345).slice(0, 8)}`,
  birthDate: `19${70 + (i % 30)}-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`,
  joinedAt: `20${10 + (i % 16)}-${String(((i * 5) % 12) + 1).padStart(2, "0")}-15`,
  givingCents: ((i * 3779) % 90000) + 1500,
}));

type DemoFilter = "status";

/** Simula a API: filtra, ordena e pagina a lista local. */
async function fetchPeople(params: PagedParams<DemoFilter>, failing: boolean): Promise<Paged<DemoPerson>> {
  await new Promise((resolve) => setTimeout(resolve, 400));
  if (failing) {
    throw new AxiosError("Network Error", "ERR_NETWORK");
  }
  let rows = PEOPLE.filter((p) => (params.q ? p.name.toLowerCase().includes(params.q.toLowerCase()) : true));
  if (params.status) rows = rows.filter((p) => p.status === params.status);
  if (params.sort) {
    const key = params.sort as keyof DemoPerson;
    const dir = params.order === "desc" ? -1 : 1;
    rows = [...rows].sort((a, b) => (a[key] > b[key] ? dir : a[key] < b[key] ? -dir : 0));
  }
  const start = (params.page - 1) * params.limit;
  return { items: rows.slice(start, start + params.limit), page: params.page, limit: params.limit, total: rows.length };
}

const MONTHS = [
  { month: "Jul", income: 1843000, expense: 1210000 },
  { month: "Ago", income: 1920000, expense: 1385000 },
  { month: "Set", income: 1755000, expense: 1490000 },
  { month: "Out", income: 2104000, expense: 1322000 },
  { month: "Nov", income: 1988000, expense: 1610000 },
  { month: "Dez", income: 2390000, expense: 1745000 },
];

const cashConfig = {
  income: { label: "Receitas", color: CHART_SERIES[0] },
  expense: { label: "Despesas", color: CHART_SERIES[1] },
} satisfies ChartConfig;

const attendanceConfig = {
  attendance: { label: "Presentes", color: CHART_SERIES[0] },
} satisfies ChartConfig;

const ATTENDANCE = [
  { week: "02/11", attendance: 14 },
  { week: "09/11", attendance: 16 },
  { week: "16/11", attendance: 12 },
  { week: "23/11", attendance: 18 },
  { week: "30/11", attendance: 17 },
  { week: "07/12", attendance: 21 },
  { week: "14/12", attendance: 19 },
];

interface CategoryRow {
  id: string;
  category: string;
  kind: "Receita" | "Despesa";
  amountCents: number;
}

const CATEGORIES: CategoryRow[] = [
  { id: "c1", category: "Dízimos", kind: "Receita", amountCents: 1820000 },
  { id: "c2", category: "Ofertas", kind: "Receita", amountCents: 412000 },
  { id: "c3", category: "Cotas e campanhas", kind: "Receita", amountCents: 158000 },
  { id: "c4", category: "Aluguel", kind: "Despesa", amountCents: -650000 },
  { id: "c5", category: "Energia e água", kind: "Despesa", amountCents: -98000 },
  { id: "c6", category: "Ação social", kind: "Despesa", amountCents: -245000 },
];

/* ------------------------------------------------------------------ página */

const SECTIONS = [
  ["basicos", "Básicos"],
  ["indicadores", "Indicadores"],
  ["tabela", "Tabela e filtros"],
  ["ficha", "Ficha em abas"],
  ["formulario", "Formulário"],
  ["graficos", "Gráficos"],
  ["relatorio", "Relatório"],
  ["formatos", "Formatos"],
  ["marcador", "Marcador"],
] as const;

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 space-y-4">
      <h2 className="border-b pb-2 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Vitrine do kit (só em desenvolvimento). Tudo com dados locais, sem a API. */
export default function KitPage() {
  return (
    <PageShell
      title="Kit de telas"
      description="Peças dos módulos com dados de exemplo. Só em desenvolvimento."
      icon={LayoutTemplate}
      actions={<StatusBadge label="DEV" tone="warning" />}
    >
      <nav aria-label="Seções do kit" className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
        <ul className="flex w-max gap-1 rounded-xl bg-muted p-1 text-sm">
          {SECTIONS.map(([id, label]) => (
            <li key={id}>
              <a
                href={`#${id}`}
                className="block rounded-lg px-3 py-1.5 text-muted-foreground hover:bg-background hover:text-foreground"
              >
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <BasicsDemo />
      <StatsDemo />
      <TableDemo />
      <TabsDemo />
      <FormDemo />
      <ChartsDemo />
      <ReportDemo />
      <FormatsDemo />
      <Section id="marcador" title="ComingSoonPage (marcador)">
        <p className="text-sm text-muted-foreground">
          Toda rota nova nasce com este marcador (casca do painel + aviso). Exemplo real:{" "}
          <Link to="/financeiro/lancamentos" className="font-medium text-primary underline-offset-4 hover:underline">
            /financeiro/lancamentos
          </Link>
          .
        </p>
        <div className="rounded-xl border p-4">
          <EmptyState icon={Construction} title="Em construção" description="Entradas, saídas e transferências." />
        </div>
      </Section>
    </PageShell>
  );
}

function BasicsDemo() {
  const [confirmOpen, setConfirmOpen] = useState(false);
  return (
    <Section id="basicos" title="Básicos">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">IconButton e ConfirmDialog</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            <IconButton icon={Edit} label="Editar" />
            <IconButton icon={FileText} label="Ver recibo" variant="outline" />
            <IconButton
              icon={Trash2}
              label="Excluir"
              className="text-destructive hover:text-destructive"
              onClick={() => setConfirmOpen(true)}
            />
            <Button className="gap-2">
              <Plus className="h-4 w-4" /> Novo
            </Button>
            <ExportMenu
              onExport={(format) =>
                exportTable(format, "pessoas-exemplo", [{ header: "Nome", value: (p: DemoPerson) => p.name }], PEOPLE)
              }
              onPrint={() => toast("Impressão de exemplo")}
            />
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">StatusBadge</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <StatusBadge {...statusProps(STATUS, "MEMBER")} />
            <StatusBadge {...statusProps(STATUS, "VISITOR")} />
            <StatusBadge {...statusProps(STATUS, "INACTIVE")} />
            <StatusBadge label="Atrasado" tone="danger" icon={XCircle} />
            <StatusBadge label="A vencer" tone="warning" icon={Clock} />
            <StatusBadge label="Fechado" tone="primary" />
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">PersonAvatar</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            <PersonAvatar name="Ana Souza" size="xs" />
            <PersonAvatar name="Bruno Lima" size="sm" />
            <PersonAvatar name="Carla Costa" size="md" />
            <PersonAvatar name="Daniel Ribeiro" size="lg" />
            <PersonAvatar name="Elisa" size="xl" />
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">EmptyState</CardTitle>
          </CardHeader>
          <CardContent>
            <EmptyState
              compact
              icon={Users}
              title="Nenhuma pessoa cadastrada"
              description="Cadastre a primeira ou importe uma planilha."
              action={<Button size="sm">Nova pessoa</Button>}
            />
          </CardContent>
        </Card>
      </div>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Excluir lançamento?"
        description="O lançamento sai do caixa e do relatório. Esta ação não tem volta."
        confirmLabel="Excluir"
        destructive
        onConfirm={async () => {
          await new Promise((r) => setTimeout(r, 600));
          toast.success("Excluído (exemplo)");
        }}
      />
    </Section>
  );
}

function StatsDemo() {
  const [loading, setLoading] = useState(false);
  return (
    <Section id="indicadores" title="StatGrid">
      <div className="flex items-center gap-2">
        <Switch id="kit-stats-loading" checked={loading} onCheckedChange={setLoading} />
        <Label htmlFor="kit-stats-loading">Carregando</Label>
      </div>
      <StatGrid
        loading={loading}
        items={[
          {
            title: "Saldo em contas",
            value: formatCents(4823150),
            icon: Wallet,
            hint: "Soma das contas e caixas ativos.",
          },
          {
            title: "Receitas do mês",
            value: formatCents(2390000),
            icon: ArrowUpCircle,
            change: "+20% sobre novembro",
            changeType: "positive",
            iconColor: "bg-emerald-100 text-emerald-700",
          },
          {
            title: "Despesas do mês",
            value: formatCents(1745000),
            icon: ArrowDownCircle,
            change: "+8% sobre novembro",
            changeType: "negative",
            iconColor: "bg-red-100 text-red-600",
          },
          { title: "Dizimistas", value: "128", icon: Heart, href: "#tabela" },
        ]}
      />
    </Section>
  );
}

function TableDemo() {
  const [failing, setFailing] = useState(false);
  const [editing, setEditing] = useState<DemoPerson | null>(null);
  const [confirmIds, setConfirmIds] = useState<string[] | null>(null);
  const table = usePagedQuery<DemoPerson, DemoFilter>({
    queryKey: ["kit", "people", failing],
    queryFn: (params) => fetchPeople(params, failing),
    filters: ["status"],
    paramPrefix: "kit_",
    defaultLimit: 10,
  });

  const columns: DataTableColumn<DemoPerson>[] = [
    {
      id: "name",
      header: "Nome",
      sortable: true,
      primary: true,
      cell: (p) => (
        <span className="flex items-center gap-3">
          <PersonAvatar name={p.name} size="sm" />
          <span className="font-medium">{p.name}</span>
        </span>
      ),
    },
    { id: "status", header: "Situação", cell: (p) => <StatusBadge {...statusProps(STATUS, p.status)} /> },
    { id: "phone", header: "Telefone", cell: (p) => formatPhone(p.phone), hideOnMobile: true },
    {
      id: "joinedAt",
      header: "Membro desde",
      sortable: true,
      cell: (p) => formatDate(p.joinedAt, "month"),
      hideOnMobile: true,
    },
    {
      id: "givingCents",
      header: "Contribuições",
      sortable: true,
      align: "right",
      cell: (p) => formatCents(p.givingCents),
    },
    {
      id: "actions",
      header: <span className="sr-only">Ações</span>,
      className: "w-12",
      hideOnMobile: true,
      cell: (p) => <IconButton icon={Edit} label={`Editar ${p.name}`} onClick={() => setEditing(p)} />,
    },
  ];

  return (
    <Section id="tabela" title="DataTable + FilterBar + usePagedQuery">
      <p className="text-sm text-muted-foreground">
        Página, busca, filtro e ordem ficam na URL (prefixo <code>kit_</code>). Clique numa linha para abrir o
        formulário.
      </p>
      <div className="flex items-center gap-2">
        <Switch id="kit-table-error" checked={failing} onCheckedChange={setFailing} />
        <Label htmlFor="kit-table-error">Simular erro de rede</Label>
      </div>
      <FilterBar
        search={{ value: table.search, onChange: table.setSearch, placeholder: "Buscar por nome" }}
        selects={[
          {
            key: "status",
            label: "Situação",
            value: table.filters.status,
            onChange: (v) => table.setFilter("status", v),
            options: [
              { value: "MEMBER", label: "Membros" },
              { value: "VISITOR", label: "Visitantes" },
              { value: "INACTIVE", label: "Inativos" },
            ],
          },
        ]}
        hasActiveFilters={table.hasActiveFilters}
        onClear={table.reset}
        actions={
          <ExportMenu
            onExport={(format) =>
              exportTable(
                format,
                "pessoas",
                [
                  { header: "Nome", value: (p: DemoPerson) => p.name, width: 28 },
                  { header: "Situação", value: (p: DemoPerson) => STATUS[p.status].label },
                  { header: "CPF", value: (p: DemoPerson) => formatCpf(p.cpf) },
                  { header: "Contribuições (R$)", value: (p: DemoPerson) => p.givingCents / 100, format: "#,##0.00" },
                ],
                PEOPLE,
              )
            }
          />
        }
      />
      <DataTable
        columns={columns}
        rowKey={(p) => p.id}
        {...table.tableProps}
        onRowClick={(p) => setEditing(p)}
        selectable
        bulkActions={(ids) => (
          <Button size="sm" variant="outline" className="gap-2 text-destructive" onClick={() => setConfirmIds(ids)}>
            <Trash2 className="h-4 w-4" /> Excluir
          </Button>
        )}
        empty={{ title: "Ninguém encontrado", description: "Mude a busca ou limpe os filtros.", icon: Users }}
      />
      <PersonSheet open={editing !== null} person={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={confirmIds !== null}
        onOpenChange={(open) => !open && setConfirmIds(null)}
        title={`Excluir ${confirmIds?.length ?? 0} pessoas?`}
        description="Exemplo de ação em lote com confirmação."
        confirmLabel="Excluir"
        destructive
        onConfirm={() => toast.success("Excluídas (exemplo)")}
      />
    </Section>
  );
}

function TabsDemo() {
  const person = PEOPLE[2];
  return (
    <Section id="ficha" title="EntityTabs">
      <EntityTabs
        urlParam="kit_aba"
        header={
          <div className="flex items-center gap-4 rounded-xl border bg-card p-4">
            <PersonAvatar name={person.name} size="lg" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-lg font-semibold">{person.name}</p>
              <p className="text-sm text-muted-foreground">Membro desde {formatDate(person.joinedAt, "month")}</p>
            </div>
            <StatusBadge {...statusProps(STATUS, person.status)} />
          </div>
        }
        tabs={[
          {
            value: "dados",
            label: "Dados",
            icon: FileText,
            content: (
              <dl className="grid gap-3 rounded-xl border bg-card p-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">CPF</dt>
                  <dd>{formatCpf(person.cpf)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Telefone</dt>
                  <dd>{formatPhone(person.phone)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Nascimento</dt>
                  <dd>{formatDate(person.birthDate, "long")}</dd>
                </div>
              </dl>
            ),
          },
          {
            value: "familia",
            label: "Família",
            icon: Users,
            content: <EmptyState compact title="Nenhum familiar ligado" />,
          },
          {
            value: "contribuicoes",
            label: "Contribuições",
            icon: HandCoins,
            badge: <span className="rounded-full bg-muted px-1.5 text-xs">12</span>,
            content: <EmptyState compact icon={HandCoins} title="Contribuições aparecem aqui" />,
          },
          {
            value: "linha",
            label: "Linha do tempo",
            icon: Clock,
            content: <EmptyState compact icon={Clock} title="Sem registros" />,
          },
        ]}
      />
    </Section>
  );
}

const personSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome."),
  cpf: z.string().refine((v) => v === "" || isValidCpf(v), "CPF inválido."),
  phone: z.string().refine((v) => v === "" || v.length >= 10, "Telefone incompleto."),
  birthDate: z.string(),
  givingCents: z.number().int().nullable(),
  failOnSave: z.boolean(),
});
type PersonForm = z.infer<typeof personSchema>;

function PersonSheet({ open, person, onClose }: { open: boolean; person: DemoPerson | null; onClose: () => void }) {
  const defaults: PersonForm = {
    name: person?.name ?? "",
    cpf: person?.cpf ?? "",
    phone: person?.phone ?? "",
    birthDate: person?.birthDate ?? "",
    givingCents: person?.givingCents ?? null,
    failOnSave: false,
  };
  return (
    <SideSheetForm
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={person ? "Editar pessoa" : "Nova pessoa"}
      description="Exemplo com react-hook-form + zod."
      schema={personSchema}
      defaultValues={defaults}
      onSubmit={async (values) => {
        await new Promise((r) => setTimeout(r, 500));
        if (values.failOnSave) {
          // Mesma forma de um 400 do ValidationPipe: cai no campo "Nome" via getApiFieldErrors.
          throw new AxiosError("Bad Request", "ERR_BAD_REQUEST", undefined, undefined, {
            status: 400,
            data: { message: ["name must be shorter than or equal to 3 characters", "photo must be a URL address"] },
          } as AxiosResponse);
        }
        // Corpo montado campo a campo, como manda o AGENTS.md.
        const body = {
          name: values.name,
          cpf: values.cpf || null,
          phone: values.phone || null,
          birthDate: values.birthDate || null,
        };
        toast.success("Salvo (exemplo)", { description: JSON.stringify(body) });
      }}
    >
      {(form) => (
        <>
          <FormRow control={form.control} name="name" label="Nome">
            {(field) => <Input autoComplete="name" {...field} />}
          </FormRow>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormRow control={form.control} name="cpf" label="CPF">
              {(field) => <CpfField {...field} />}
            </FormRow>
            <FormRow control={form.control} name="phone" label="Telefone">
              {(field) => <PhoneField {...field} />}
            </FormRow>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormRow control={form.control} name="birthDate" label="Nascimento">
              {(field) => <DateField {...field} className="sm:w-full" />}
            </FormRow>
            <FormRow control={form.control} name="givingCents" label="Valor" description="Digite só os números.">
              {(field) => <MoneyInput {...field} />}
            </FormRow>
          </div>
          <FormRow control={form.control} name="failOnSave" label="Simular erro 400 da API">
            {(field) => <Switch checked={field.value} onCheckedChange={field.onChange} ref={field.ref} />}
          </FormRow>
        </>
      )}
    </SideSheetForm>
  );
}

function FormDemo() {
  const [cents, setCents] = useState<number | null>(123456);
  const [cpf, setCpf] = useState("52998224725");
  const [phone, setPhone] = useState("11987654321");
  const [date, setDate] = useState("2026-12-20");
  const [sheetOpen, setSheetOpen] = useState(false);
  return (
    <Section id="formulario" title="Campos e SideSheetForm">
      <div className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5">
          <Label>MoneyInput</Label>
          <MoneyInput value={cents} onChange={setCents} allowNegative />
          <p className="text-xs text-muted-foreground">centavos: {String(cents)}</p>
        </div>
        <div className="space-y-1.5">
          <Label>CpfField</Label>
          <CpfField value={cpf} onChange={setCpf} />
          <p className="text-xs text-muted-foreground">
            {cpf} · {isValidCpf(cpf) ? "válido" : "inválido"}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label>PhoneField</Label>
          <PhoneField value={phone} onChange={setPhone} />
          <p className="text-xs text-muted-foreground">{phone}</p>
        </div>
        <div className="space-y-1.5">
          <Label>DateField</Label>
          <DateField value={date} onChange={setDate} className="sm:w-full" />
          <p className="text-xs text-muted-foreground">{formatDate(date, "long")}</p>
        </div>
      </div>
      <Button variant="outline" className="gap-2" onClick={() => setSheetOpen(true)}>
        <Plus className="h-4 w-4" /> Abrir formulário vazio
      </Button>
      <PersonSheet open={sheetOpen} person={null} onClose={() => setSheetOpen(false)} />
    </Section>
  );
}

function ChartsDemo() {
  const [state, setState] = useState<"ok" | "loading" | "empty" | "error">("ok");
  const error = state === "error" ? new AxiosError("Network Error", "ERR_NETWORK") : undefined;
  return (
    <Section id="graficos" title="ChartCard">
      <div role="group" aria-label="Estado dos gráficos" className="flex w-max gap-0.5 rounded-xl bg-muted p-1 text-sm">
        {(["ok", "loading", "empty", "error"] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={state === s}
            onClick={() => setState(s)}
            className={
              state === s
                ? "rounded-lg bg-background px-3 py-1 font-semibold shadow-sm"
                : "rounded-lg px-3 py-1 text-muted-foreground"
            }
          >
            {{ ok: "Com dados", loading: "Carregando", empty: "Vazio", error: "Erro" }[s]}
          </button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard
          title="Receitas × despesas"
          description="Últimos 6 meses"
          config={cashConfig}
          loading={state === "loading"}
          empty={state === "empty"}
          error={error}
          onRetry={() => setState("ok")}
        >
          <BarChart data={MONTHS} barGap={2} margin={{ left: 4, right: 4 }}>
            <CartesianGrid vertical={false} stroke={CHART_GRID} />
            <XAxis dataKey="month" tickLine={false} axisLine={false} />
            <YAxis
              width={44}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v: number) => `${Math.round(v / 100000)} mil`}
            />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  formatter={(v, name) =>
                    `${cashConfig[name as keyof typeof cashConfig]?.label ?? name}: ${formatCents(Number(v))}`
                  }
                />
              }
            />
            <ChartLegend content={<ChartLegendContent />} />
            <Bar dataKey="income" fill="var(--color-income)" radius={[4, 4, 0, 0]} maxBarSize={24} />
            <Bar dataKey="expense" fill="var(--color-expense)" radius={[4, 4, 0, 0]} maxBarSize={24} />
          </BarChart>
        </ChartCard>
        <ChartCard
          title="Presença na célula"
          description="Últimas 7 reuniões"
          config={attendanceConfig}
          loading={state === "loading"}
          empty={state === "empty"}
          error={error}
          onRetry={() => setState("ok")}
        >
          <LineChart data={ATTENDANCE} margin={{ left: 4, right: 12, top: 8 }}>
            <CartesianGrid vertical={false} stroke={CHART_GRID} />
            <XAxis dataKey="week" tickLine={false} axisLine={false} />
            <YAxis width={28} tickLine={false} axisLine={false} allowDecimals={false} />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Line
              dataKey="attendance"
              type="monotone"
              stroke="var(--color-attendance)"
              strokeWidth={2}
              dot={{ r: 4, strokeWidth: 2, stroke: "#fff", fill: "var(--color-attendance)" }}
              activeDot={{ r: 5 }}
            />
          </LineChart>
        </ChartCard>
      </div>
    </Section>
  );
}

function ReportDemo() {
  const [period, setPeriod] = useState(monthRange(0));
  const total = CATEGORIES.reduce((sum, c) => sum + c.amountCents, 0);
  const columns: ReportColumn<CategoryRow>[] = [
    { id: "category", header: "Categoria", value: (r) => r.category, width: 24 },
    { id: "kind", header: "Tipo", value: (r) => r.kind },
    {
      id: "amount",
      header: "Valor",
      align: "right",
      value: (r) => r.amountCents / 100,
      format: "#,##0.00",
      print: (r) => formatCents(r.amountCents),
      cell: (r) => (
        <span className={r.amountCents < 0 ? "text-red-600" : r.id === "total" ? "" : "text-emerald-700"}>
          {formatCents(r.amountCents)}
        </span>
      ),
    },
  ];
  const chartData = useMemo(
    () => CATEGORIES.map((c) => ({ category: c.category, value: Math.abs(c.amountCents) })),
    [],
  );
  const config = { value: { label: "Valor", color: CHART_SERIES[0] } } satisfies ChartConfig;
  return (
    <Section id="relatorio" title="ReportPage (sem a casca, dentro desta página)">
      <div className="rounded-xl border bg-background p-4">
        <ReportPage
          bare
          title="Resultado por categoria"
          description="Exemplo de DRE simplificado."
          icon={FileText}
          fileName="resultado-por-categoria"
          printSubtitle={`${formatDate(period.from)} a ${formatDate(period.to)}`}
          filters={<FilterBar period={{ value: period, onChange: setPeriod }} />}
          summary={[
            {
              title: "Receitas",
              value: formatCents(2390000),
              icon: ArrowUpCircle,
              iconColor: "bg-emerald-100 text-emerald-700",
            },
            {
              title: "Despesas",
              value: formatCents(993000),
              icon: ArrowDownCircle,
              iconColor: "bg-red-100 text-red-600",
            },
            { title: "Resultado", value: formatCents(total), icon: Wallet },
          ]}
          chart={
            <ChartCard title="Valor por categoria" config={config}>
              <BarChart data={chartData} layout="vertical" margin={{ left: 8, right: 16 }}>
                <CartesianGrid horizontal={false} stroke={CHART_GRID} />
                <XAxis
                  type="number"
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v: number) => `${Math.round(v / 100000)} mil`}
                />
                <YAxis type="category" dataKey="category" width={120} tickLine={false} axisLine={false} />
                <ChartTooltip content={<ChartTooltipContent formatter={(v) => formatCents(Number(v))} />} />
                <Bar dataKey="value" fill="var(--color-value)" radius={[0, 4, 4, 0]} maxBarSize={24} />
              </BarChart>
            </ChartCard>
          }
          columns={columns}
          rows={CATEGORIES}
          rowKey={(r) => r.id}
          totalsRow={{ id: "total", category: "Resultado", kind: "Receita", amountCents: total }}
        />
      </div>
    </Section>
  );
}

function FormatsDemo() {
  const [text, setText] = useState("1.234,56");
  const samples: [string, string][] = [
    ["formatCents(123456)", formatCents(123456)],
    ["formatCents(-5000)", formatCents(-5000)],
    ["formatCents(null)", formatCents(null)],
    ['formatDate("2026-12-20")', formatDate("2026-12-20")],
    ['formatDate("2026-12-20", "long")', formatDate("2026-12-20", "long")],
    ['formatDate("2026-12-20", "month")', formatDate("2026-12-20", "month")],
    ['formatDate("2026-12-20T22:30:00Z", "datetime")', formatDate("2026-12-20T22:30:00Z", "datetime")],
    ['formatCpf("52998224725")', formatCpf("52998224725")],
    ['formatPhone("11987654321")', formatPhone("11987654321")],
    ["monthRange(-1)", JSON.stringify(monthRange(-1))],
  ];
  return (
    <Section id="formatos" title="Formatos (@/lib/format)">
      <div className="overflow-hidden rounded-xl border bg-card">
        <table className="w-full text-sm">
          <tbody>
            {samples.map(([call, result]) => (
              <tr key={call} className="border-b last:border-0">
                <td className="px-4 py-2 font-mono text-xs text-muted-foreground">{call}</td>
                <td className="px-4 py-2 text-right tabular-nums">{result}</td>
              </tr>
            ))}
            <tr>
              <td className="px-4 py-2">
                <Input
                  aria-label="Texto para parseMoneyToCents"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  className="h-8 max-w-[12rem]"
                />
              </td>
              <td className="px-4 py-2 text-right font-mono text-xs">
                parseMoneyToCents → {String(parseMoneyToCents(text))}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </Section>
  );
}
