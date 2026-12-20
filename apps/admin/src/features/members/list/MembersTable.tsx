import { MessageCircle } from "lucide-react";
import type { ReactNode } from "react";
import {
  DataTable,
  FilterBar,
  StatusBadge,
  statusProps,
  usePagedQuery,
  PersonAvatar,
  type DataTableColumn,
} from "@/components/kit";
import { formatPhone, onlyDigits } from "@/lib/format";
import { membersApi } from "../shared/members-api";
import { MEMBER_STATUS, STATUS_OPTIONS, memberKeys, type MemberListItem } from "../shared/types";
import { useMemberOptions } from "../shared/use-member-options";

type Filter = "status" | "branchId" | "titleId" | "archived" | "convertedSince";

export interface MembersTableProps {
  /** Prefixo dos parâmetros na URL (duas listas na mesma tela). */
  paramPrefix?: string;
  defaultFilters?: Partial<Record<Filter, string>>;
  /** Esconde o filtro de situação (a tela já fixa a situação). */
  hideStatusFilter?: boolean;
  /** Ações extras por linha (ex.: tornar membro). */
  rowActions?: (m: MemberListItem) => ReactNode;
  emptyTitle?: string;
}

/** Whatsapp só quando o número é marcado como WhatsApp. */
export function PhoneCell({ m }: { m: MemberListItem }) {
  if (!m.phone) return <span className="text-muted-foreground">—</span>;
  const digits = onlyDigits(m.phone);
  return (
    <span className="inline-flex items-center gap-1.5">
      {formatPhone(m.phone)}
      {m.phoneIsWhatsapp && digits.length >= 10 && (
        <a
          href={`https://wa.me/55${digits}`}
          target="_blank"
          rel="noreferrer"
          title="Chamar no WhatsApp"
          aria-label={`Chamar ${m.fullName} no WhatsApp`}
          className="text-emerald-600 hover:text-emerald-700"
          onClick={(e) => e.stopPropagation()}
        >
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
        </a>
      )}
    </span>
  );
}

/** Lista de pessoas com busca, filtros, ordenação e paginação na URL. */
export function MembersTable({ paramPrefix, defaultFilters, hideStatusFilter, rowActions, emptyTitle }: MembersTableProps) {
  const options = useMemberOptions();
  const table = usePagedQuery<MemberListItem, Filter>({
    queryKey: [...memberKeys.list, paramPrefix ?? ""],
    queryFn: (params) => membersApi.list(params),
    filters: ["status", "branchId", "titleId", "archived", "convertedSince"],
    defaultFilters,
    defaultSort: { key: "name", order: "asc" },
    paramPrefix,
  });

  const columns: DataTableColumn<MemberListItem>[] = [
    {
      id: "name",
      header: "Nome",
      sortable: true,
      primary: true,
      cell: (m) => (
        <div className="flex min-w-0 items-center gap-3">
          <PersonAvatar name={m.fullName} photoUrl={m.photoUrl} size="sm" />
          <div className="min-w-0">
            <p className="truncate font-medium">{m.socialName || m.fullName}</p>
            {m.registrationNumber != null && (
              <p className="text-xs text-muted-foreground">Matrícula {m.registrationNumber}</p>
            )}
          </div>
        </div>
      ),
    },
    {
      id: "status",
      header: "Situação",
      sortable: true,
      cell: (m) => <StatusBadge {...statusProps(MEMBER_STATUS, m.status)} />,
    },
    { id: "phone", header: "Telefone", cell: (m) => <PhoneCell m={m} /> },
    { id: "branch", header: "Filial", hideOnMobile: true, cell: (m) => m.branch?.name ?? "—" },
    { id: "title", header: "Cargo", hideOnMobile: true, cell: (m) => m.title?.name ?? "—" },
  ];
  if (rowActions) {
    columns.push({ id: "actions", header: "", align: "right", cell: (m) => rowActions(m) });
  }

  return (
    <div className="space-y-4">
      <FilterBar
        search={{ value: table.search, onChange: table.setSearch, placeholder: "Buscar por nome, CPF, e-mail ou telefone" }}
        selects={[
          ...(hideStatusFilter
            ? []
            : [
                {
                  key: "status",
                  label: "Situação",
                  value: table.filters.status ?? "",
                  onChange: (v: string) => table.setFilter("status", v),
                  options: STATUS_OPTIONS,
                },
              ]),
          ...(options.branches.length > 1
            ? [
                {
                  key: "branchId",
                  label: "Filial",
                  value: table.filters.branchId ?? "",
                  onChange: (v: string) => table.setFilter("branchId", v),
                  options: options.branches.map((b) => ({ value: b.id, label: b.name })),
                },
              ]
            : []),
          ...(options.titles.length > 0
            ? [
                {
                  key: "titleId",
                  label: "Cargo",
                  value: table.filters.titleId ?? "",
                  onChange: (v: string) => table.setFilter("titleId", v),
                  options: options.titles.map((t) => ({ value: t.id, label: t.name })),
                },
              ]
            : []),
          {
            key: "archived",
            label: "Arquivadas",
            value: table.filters.archived ?? "",
            onChange: (v: string) => table.setFilter("archived", v),
            allLabel: "Ativas",
            options: [{ value: "true", label: "Só arquivadas" }],
          },
        ]}
        hasActiveFilters={table.hasActiveFilters}
        onClear={table.reset}
      />
      <DataTable
        columns={columns}
        rowKey={(m) => m.id}
        {...table.tableProps}
        rowHref={(m) => `/pessoas/${m.id}`}
        empty={{ title: emptyTitle ?? "Ninguém por aqui ainda", description: "Cadastre uma pessoa ou mude a busca." }}
      />
    </div>
  );
}
