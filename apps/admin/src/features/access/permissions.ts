import type { PermissionLevel, PermissionModule } from "@/lib/auth-storage";

export interface PermissionModuleMeta {
  module: PermissionModule;
  label: string;
  description: string;
}

/** Módulos passíveis de permissão, com rótulos em português para a UI. */
export const PERMISSION_MODULES: PermissionModuleMeta[] = [
  {
    module: "DASHBOARD",
    label: "Visão geral",
    description: "Painel inicial e indicadores.",
  },
  {
    module: "EVENTS",
    label: "Eventos",
    description: "Eventos, etiquetas, campos e programação.",
  },
  {
    module: "EVENT_REGISTRATIONS",
    label: "Inscrições",
    description: "Inscrições em eventos.",
  },
  {
    module: "EVENT_TICKETS",
    label: "Ingressos",
    description: "Tipos de ingresso dos eventos.",
  },
  {
    module: "CHECKIN",
    label: "Funcionamento interno",
    description: "Check-in de eventos (leitura de QR e entrada).",
  },
  {
    module: "MEMBERS",
    label: "Membros",
    description: "Ficha das pessoas: membros, visitantes, família e vida eclesiástica.",
  },
  {
    module: "FINANCIAL",
    label: "Financeiro",
    description: "Lançamentos, dízimos e ofertas, contas, relatórios, cotas e links de pagamento.",
  },
  {
    module: "FINANCIAL_ADMIN",
    label: "Financeiro — administração",
    description: "Fechar período, aprovar despesa, configurar plano de contas e contas.",
  },
  {
    module: "SITE",
    label: "Site",
    description: "Conteúdo público do site.",
  },
  {
    module: "CHURCH",
    label: "Igreja",
    description: "Informações da igreja, filiais, pastores, ministérios, redes sociais e agenda.",
  },
  {
    module: "WORSHIP",
    label: "Cultos",
    description: "Músicas, tempos, climas e roteiro do culto.",
  },
  {
    module: "SERMONS",
    label: "Palavras",
    description: "Sermões do pregador: esboço, slides e envio para o culto.",
  },
  {
    module: "SCHEDULES",
    label: "Escalas",
    description: "Escalas de voluntários, funções dos ministérios e confirmações.",
  },
  {
    module: "CELLS",
    label: "Células",
    description: "Células, participantes, frequência semanal e supervisão.",
  },
  {
    module: "MEDIA",
    label: "Mídia — equipe",
    description: "Acervo, demandas e envio de arquivos.",
  },
  {
    module: "MEDIA_ADMIN",
    label: "Mídia — coordenação",
    description: "Triagem de pedidos, aprovações, configurações e fila de processamento.",
  },
  {
    module: "MEDIA_PHOTOS",
    label: "Mídia — fotos do culto",
    description: "Álbuns de fotos do culto: envio e curadoria.",
  },
  {
    module: "SETTINGS",
    label: "Configurações",
    description: "Credenciais Asaas e origens públicas.",
  },
  {
    module: "USERS",
    label: "Equipe",
    description: "Utilizadores, grupos e convites.",
  },
];

export const PERMISSION_LEVEL_LABELS: Record<PermissionLevel, string> = {
  VIEW: "Ver",
  EDIT: "Editar",
};

export const ADMIN_USER_STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Ativo",
  PENDING_APPROVAL: "Pendente",
  INVITED: "Convidado",
  SUSPENDED: "Suspenso",
};

export interface PermissionEntry {
  module: PermissionModule;
  level: PermissionLevel;
}

export interface GroupTemplate {
  name: string;
  description: string;
  entries: PermissionEntry[];
}

/** Modelos prontos para acelerar a criação de grupos. */
export const GROUP_TEMPLATES: GroupTemplate[] = [
  {
    name: "Leitor de eventos",
    description: "Consulta eventos e inscrições, sem editar.",
    entries: [
      { module: "EVENTS", level: "VIEW" },
      { module: "EVENT_REGISTRATIONS", level: "VIEW" },
    ],
  },
  {
    name: "Editor de eventos",
    description: "Gere eventos, inscrições e ingressos.",
    entries: [
      { module: "EVENTS", level: "EDIT" },
      { module: "EVENT_REGISTRATIONS", level: "EDIT" },
      { module: "EVENT_TICKETS", level: "EDIT" },
    ],
  },
  {
    name: "Voluntário (check-in)",
    description: "Check-in na entrada do evento, sem gerir eventos.",
    entries: [{ module: "CHECKIN", level: "EDIT" }],
  },
  {
    name: "Equipe de louvor",
    description: "Monta as músicas e o roteiro do culto.",
    entries: [{ module: "WORSHIP", level: "EDIT" }],
  },
  {
    name: "Pregadores",
    description: "Escreve as palavras e as envia para o culto.",
    entries: [{ module: "SERMONS", level: "EDIT" }],
  },
  {
    name: "Financeiro",
    description: "Acesso completo ao módulo financeiro.",
    entries: [{ module: "FINANCIAL", level: "EDIT" }],
  },
  {
    name: "Tesouraria",
    description: "Financeiro completo, com fechamento de período, aprovação de despesa e plano de contas.",
    entries: [
      { module: "FINANCIAL", level: "EDIT" },
      { module: "FINANCIAL_ADMIN", level: "EDIT" },
      { module: "MEMBERS", level: "VIEW" },
    ],
  },
  {
    name: "Secretaria",
    description: "Mantém a ficha das pessoas e consulta escalas e células.",
    entries: [
      { module: "MEMBERS", level: "EDIT" },
      { module: "SCHEDULES", level: "VIEW" },
      { module: "CELLS", level: "VIEW" },
    ],
  },
  {
    name: "Líder de ministério",
    description: "Monta as escalas do ministério e consulta as pessoas.",
    entries: [
      { module: "SCHEDULES", level: "EDIT" },
      { module: "MEMBERS", level: "VIEW" },
    ],
  },
  {
    name: "Líder de célula",
    description: "Cuida da célula e lança a frequência; consulta as pessoas.",
    entries: [
      { module: "CELLS", level: "EDIT" },
      { module: "MEMBERS", level: "VIEW" },
    ],
  },
  {
    name: "Gestor de equipe",
    description: "Gere utilizadores e vê configurações.",
    entries: [
      { module: "USERS", level: "EDIT" },
      { module: "SETTINGS", level: "VIEW" },
    ],
  },
];
