import type { StatusMap } from "@/components/kit";

export type CellStatus = "ACTIVE" | "CLOSED" | "MULTIPLIED";
export type CellFrequency = "WEEKLY" | "BIWEEKLY" | "MONTHLY";
export type CellKind = "MIXED" | "MEN" | "WOMEN" | "COUPLES" | "YOUTH" | "TEENS" | "KIDS" | "SENIORS" | "OTHER";
export type LeaderRole = "LEADER" | "ASSISTANT";

export const cellKeys = {
  all: ["cells"] as const,
  list: ["cells", "list"] as const,
  mine: ["cells", "mine"] as const,
  options: ["cells", "options"] as const,
  nodes: ["cells", "nodes"] as const,
  nodeTypes: ["cells", "node-types"] as const,
  lessons: ["cells", "lessons"] as const,
  detail: (id: string) => ["cells", "detail", id] as const,
  participants: (id: string) => ["cells", "participants", id] as const,
  grid: (id: string, from: string, to: string) => ["cells", "grid", id, from, to] as const,
  gridAll: (id: string) => ["cells", "grid", id] as const,
  meeting: (id: string, mid: string) => ["cells", "meeting", id, mid] as const,
  form: (id: string) => ["cells", "meeting-form", id] as const,
  calendar: (id: string, from: string, to: string) => ["cells", "calendar", id, from, to] as const,
  generalCalendar: ["cells", "general-calendar"] as const,
  recess: (id: string | null) => ["cells", "recess", id ?? "general"] as const,
  roles: (id: string) => ["cells", "roles", id] as const,
  goals: (id: string) => ["cells", "goals", id] as const,
  consolidation: ["cells", "consolidation"] as const,
  supervision: ["cells", "supervision"] as const,
  settings: ["cells", "settings"] as const,
};

export const CELL_STATUS: StatusMap<CellStatus> = {
  ACTIVE: { label: "Ativa", tone: "success" },
  CLOSED: { label: "Encerrada", tone: "neutral" },
  MULTIPLIED: { label: "Multiplicada", tone: "info" },
};

export const STATUS_OPTIONS = [
  { value: "ACTIVE", label: "Ativas" },
  { value: "CLOSED", label: "Encerradas" },
  { value: "MULTIPLIED", label: "Multiplicadas" },
];

export const KIND_OPTIONS: { value: CellKind; label: string }[] = [
  { value: "MIXED", label: "Mista" },
  { value: "MEN", label: "Homens" },
  { value: "WOMEN", label: "Mulheres" },
  { value: "COUPLES", label: "Casais" },
  { value: "YOUTH", label: "Jovens" },
  { value: "TEENS", label: "Adolescentes" },
  { value: "KIDS", label: "Crianças" },
  { value: "SENIORS", label: "Melhor idade" },
  { value: "OTHER", label: "Outro" },
];

export const FREQUENCY_OPTIONS: { value: CellFrequency; label: string }[] = [
  { value: "WEEKLY", label: "Toda semana" },
  { value: "BIWEEKLY", label: "A cada 15 dias" },
  { value: "MONTHLY", label: "Uma vez por mês" },
];

export const WEEKDAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
export const WEEKDAY_OPTIONS = WEEKDAYS.map((label, i) => ({ value: String(i), label }));

export interface CellLeaderInfo {
  memberId: string;
  role: LeaderRole;
  name: string;
}

export interface CellSummary {
  id: string;
  name: string;
  kind: CellKind;
  status: CellStatus;
  weekday: number | null;
  startsAt: string | null;
  endsAt: string | null;
  frequency: CellFrequency;
  isOnline: boolean;
  nodeId: string | null;
  nodePath: string[];
  branchId: string | null;
  city: string | null;
  district: string | null;
  participantsCount: number;
  leaders: CellLeaderInfo[];
  expectedDate: string | null;
  overdue: boolean;
  lastMeetingDate: string | null;
}

export interface CellDetail extends CellSummary {
  description: string | null;
  zipCode: string | null;
  street: string | null;
  streetNumber: string | null;
  complement: string | null;
  state: string | null;
  latitude: number | null;
  longitude: number | null;
  onlineUrl: string | null;
  isPublic: boolean;
  publicLeaderContact: boolean;
  rolesRotate: boolean;
  closedAt: string | null;
  closedReason: string | null;
  originCell: { id: string; name: string } | null;
  branchName: string | null;
  goals: { multiplicationDate: string | null; goalParticipants: number | null; newHost: { memberId: string; name: string | null } | null };
  canManage: boolean;
}

export interface MineParticipant {
  memberId: string;
  name: string;
  phone: string | null;
  phoneIsWhatsapp: boolean;
  birthDate: string | null;
}

export interface MineCell extends CellSummary {
  myRole: LeaderRole | null;
  participants: MineParticipant[];
}

export interface ParticipantItem {
  id: string;
  memberId: string;
  name: string;
  phone: string | null;
  phoneIsWhatsapp: boolean;
  birthDate: string | null;
  memberStatus: string | null;
  joinedAt: string | null;
  leftAt: string | null;
  leftReason: string | null;
}

export interface NodeType {
  id: string;
  name: string;
  level: number;
  active: boolean;
  nodesCount?: number;
}

export interface NodeItem {
  id: string;
  typeId: string;
  typeName: string;
  typeLevel: number;
  parentId: string | null;
  name: string;
  branchId: string | null;
  active: boolean;
  cellsCount: number;
  leaders: { memberId: string; name: string }[];
}

export interface LessonItem {
  id: string;
  title: string;
  description: string | null;
  linkUrl: string | null;
  fileName: string | null;
  fileUrl: string | null;
  published: boolean;
}

export interface CellOptions {
  branches: { id: string; name: string }[];
  nodes: NodeItem[];
  nodeTypes: NodeType[];
  lessons: { id: string; title: string }[];
}

export interface MeetingListItem {
  id: string;
  date: string;
  canceled: boolean;
  cancelReason: string | null;
  speaker: string | null;
  topic: string | null;
  presentCount: number;
  visitorsCount: number;
  godPresence: number | null;
  decisionsCount: number;
  offeringCents: number;
  supervisorVisit: boolean;
}

export interface MeetingDetail {
  id: string;
  cellId: string;
  date: string;
  canceled: boolean;
  cancelReason: string | null;
  speaker: { memberId: string; name: string } | null;
  lessonId: string | null;
  otherTopic: string | null;
  godPresence: number | null;
  happenings: string | null;
  supervisorVisit: boolean;
  decisionsCount: number;
  offeringCents: number;
  ledgerEntryId: string | null;
  photoUrl: string | null;
  present: { memberId: string; name: string }[];
  visitors: { memberId: string; name: string }[];
}

export interface MeetingForm {
  cellId: string;
  cellName: string;
  suggestedDate: string;
  defaultSpeakerId: string | null;
  roster: { memberId: string; name: string; leaderRole: LeaderRole | null }[];
}

export interface GridPerson {
  memberId: string;
  name: string;
  phone: string | null;
  role: "LEADER" | "ASSISTANT" | "PARTICIPANT" | "FORMER";
  marks: Record<string, boolean | null>;
  presentCount: number;
  eligibleCount: number;
  percent: number | null;
}

export interface Grid {
  from: string;
  to: string;
  meetings: {
    id: string;
    date: string;
    canceled: boolean;
    cancelReason: string | null;
    presentCount: number;
    visitorsCount: number;
    visitors: string[];
  }[];
  people: GridPerson[];
  totals: { meetingsHeld: number; meetingsCanceled: number; averagePresent: number; averageVisitors: number; totalVisitors: number };
}

export interface MeetingBody {
  date: string;
  canceled: boolean;
  cancelReason: string | null;
  speakerMemberId: string | null;
  lessonId: string | null;
  otherTopic: string | null;
  godPresence: number | null;
  happenings: string | null;
  supervisorVisit: boolean;
  decisionsCount: number;
  offeringCents: number;
  presentMemberIds: string[];
  visitorMemberIds: string[];
  newVisitors: { fullName: string; phone: string | null; decided?: boolean }[];
  decisionMemberIds?: string[];
}

export type CellBody = Partial<{
  name: string;
  kind: CellKind;
  description: string | null;
  weekday: number | null;
  startsAt: string | null;
  endsAt: string | null;
  frequency: CellFrequency;
  zipCode: string | null;
  street: string | null;
  streetNumber: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
  isOnline: boolean;
  onlineUrl: string | null;
  isPublic: boolean;
  publicLeaderContact: boolean;
  rolesRotate: boolean;
  nodeId: string | null;
  branchId: string | null;
  leaders: { memberId: string; role: LeaderRole }[];
}>;

// ---------- Onda 3 ----------

export type PlanningEventType = "COMMUNION" | "EVANGELISM" | "PRAYER" | "PLANNING" | "OTHER";

export const PLANNING_TYPES: { value: PlanningEventType; label: string; color: string }[] = [
  { value: "COMMUNION", label: "Comunhão do grupo", color: "#2563eb" },
  { value: "EVANGELISM", label: "Evangelismo", color: "#16a34a" },
  { value: "PRAYER", label: "Oração", color: "#0891b2" },
  { value: "PLANNING", label: "Planejamento", color: "#d97706" },
  { value: "OTHER", label: "Outro", color: "#dc2626" },
];

export type CalendarKind = "PLANNING" | "MEETING" | "RECESS" | "GENERAL_RECESS" | "MULTIPLICATION" | "BIRTHDAY";

export interface CalendarItem {
  id: string;
  kind: CalendarKind;
  title: string;
  startDate: string;
  endDate: string;
  allDay: boolean;
  startTime: string | null;
  endTime: string | null;
  type: PlanningEventType | null;
  cellId: string | null;
  cellName: string | null;
  meetingId?: string | null;
  canceled?: boolean;
  description?: string | null;
}

export interface PlanningEvent {
  id: string;
  cellId: string;
  type: PlanningEventType;
  title: string;
  description: string | null;
  allDay: boolean;
  startDate: string;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
}

export interface PlanningEventBody {
  type: PlanningEventType;
  title: string;
  description: string | null;
  allDay: boolean;
  startDate: string;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
}

export interface RecessItem {
  id: string;
  cellId: string | null;
  startDate: string;
  endDate: string;
  reason: string | null;
}

export type RoleKey = "WORSHIP" | "HOSPITALITY" | "GROUP_ACTIVITY" | "WEEKLY_ATTENDANCE" | "CONNECTION_EVENTS";

export interface RolesData {
  rotate: boolean;
  roster: { memberId: string; name: string }[];
  items: { role: RoleKey; label: string; memberId: string | null; name: string | null }[];
}

export interface GoalsData {
  multiplicationDate: string | null;
  goalParticipants: number | null;
  participantsCount: number;
  newHost: { memberId: string; name: string | null } | null;
  trainees: { memberId: string; name: string }[];
  roster: { memberId: string; name: string }[];
  editable: boolean;
}

export interface MultiplyBody {
  name: string;
  leaderMemberId: string;
  assistantMemberIds: string[];
  participantMemberIds: string[];
  weekday: number | null;
  startsAt: string | null;
  endsAt: string | null;
  district: string | null;
  city: string | null;
  endMother: boolean;
}

export type ConsolidationStatus = "DECISION" | "TRIAGE" | "ASSIGNED" | "FOLLOWING" | "COMPLETED" | "INTERRUPTED";

export const CONSOLIDATION_STAGES: { value: ConsolidationStatus; label: string; hint: string; tone: "info" | "warning" | "primary" | "success" | "neutral" | "danger" }[] = [
  { value: "DECISION", label: "Decisão", hint: "Decidiu por Cristo; ainda não foi olhado", tone: "info" },
  { value: "TRIAGE", label: "Triagem", hint: "Em análise pela coordenação", tone: "warning" },
  { value: "ASSIGNED", label: "Designado", hint: "Tem um consolidador responsável", tone: "primary" },
  { value: "FOLLOWING", label: "Acompanhando", hint: "Em acompanhamento", tone: "primary" },
  { value: "COMPLETED", label: "Concluída", hint: "Consolidação concluída", tone: "success" },
  { value: "INTERRUPTED", label: "Interrompida", hint: "Acompanhamento interrompido", tone: "danger" },
];

export const CONSOLIDATION_STATUS: StatusMap<ConsolidationStatus> = Object.fromEntries(
  CONSOLIDATION_STAGES.map((s) => [s.value, { label: s.label, tone: s.tone }]),
) as StatusMap<ConsolidationStatus>;

export interface ConsolidationItem {
  id: string;
  status: ConsolidationStatus;
  memberId: string;
  name: string;
  phone: string | null;
  phoneIsWhatsapp: boolean;
  cellId: string | null;
  cellName: string | null;
  decisionDate: string;
  source: string | null;
  consolidator: { memberId: string; name: string } | null;
  supervisor: { memberId: string; name: string } | null;
  assignedAt: string | null;
  finishedAt: string | null;
  interruptedReason: string | null;
  notesCount: number;
}

export interface ConsolidationDetail extends ConsolidationItem {
  notes: { id: string; text: string; createdAt: string; author: string | null }[];
}

export interface ConsolidationBoard {
  stages: ConsolidationStatus[];
  counts: Record<ConsolidationStatus, number>;
  items: ConsolidationItem[];
  canManage: boolean;
}

export interface SupervisionData {
  from: string;
  to: string;
  nodeId: string | null;
  canManage: boolean;
  totals: {
    activeCells: number;
    closedCells: number;
    meetingsHeld: number;
    averageAttendance: number;
    visitors: number;
    decisions: number;
    overdueReports: number;
    multiplications: number;
    participants: number;
    participantsAtStart: number;
    participantsAtEnd: number;
    growthPercent: number | null;
  };
  groups: { id: string; name: string; cells: number; participants: number; meetings: number; averageAttendance: number; visitors: number; decisions: number; overdue: number }[];
  series: { weekStart: string; meetings: number; averageAttendance: number; visitors: number; decisions: number }[];
  cells: {
    id: string;
    name: string;
    nodePath: string[];
    leader: string | null;
    participants: number;
    meetings: number;
    averageAttendance: number;
    visitors: number;
    decisions: number;
    overdue: boolean;
    lastMeetingDate: string | null;
  }[];
}

export interface CellSettingsData {
  offeringAccountId: string | null;
  offeringCategoryId: string | null;
  offeringCostCenterId: string | null;
}

export interface CellSettingsOptions {
  accounts: { id: string; name: string; isDefault: boolean }[];
  categories: { id: string; name: string; systemKey: string | null; parentId: string | null }[];
  costCenters: { id: string; name: string }[];
  defaultCategoryId: string | null;
}

export type LedgerSyncStatus = "NONE" | "SYNCED" | "NOT_CONFIGURED" | "FAILED";
export interface LedgerSync {
  status: LedgerSyncStatus;
  message: string | null;
  ledgerEntryId: string | null;
}
