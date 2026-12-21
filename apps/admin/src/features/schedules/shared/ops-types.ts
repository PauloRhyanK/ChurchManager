/** Tipos das telas da Onda 3 de Escalas (geração automática, saúde, trocas, times, check-in, relatórios). */
import type { VolunteeringStatus } from "./types";

export interface AutoReason {
  code: string;
  label: string;
  count: number;
}
export interface AutoSlot {
  slotId: string;
  roleId: string;
  roleName: string;
  min: number;
  max: number;
  filled: number;
  assigned: { memberId: string; name: string; priority: number }[];
  missing: number;
  reasons: AutoReason[];
}
export interface AutoEvent {
  eventId: string;
  name: string;
  date: string;
  time: string;
  slots: AutoSlot[];
}
export interface AutoPlan {
  ministry: { id: string; name: string };
  events: AutoEvent[];
  totals: { assigned: number; missing: number; slots: number };
}

export type HealthLevel = "OK" | "WARNING" | "CRITICAL";
export interface HealthEvent {
  eventId: string;
  scheduleId: string;
  ministryId: string;
  ministryName: string;
  name: string;
  date: string;
  time: string;
  level: HealthLevel;
  counts: { belowMin: number; pending: number; notNotified: number; declined: number; swapRequested: number; conflicts: number };
  issues: { kind: string; severity: "WARNING" | "CRITICAL"; message: string }[];
}
export interface HealthData {
  from: string;
  to: string;
  summary: { events: number; critical: number; warning: number; ok: number; issues: number };
  byMinistry: { ministryId: string; name: string; level: HealthLevel; events: number; critical: number; warning: number; ok: number; issues: number }[];
  events: HealthEvent[];
}

export interface TeamMemberItem {
  memberId: string;
  name: string;
  roleId: string | null;
  roleName: string | null;
}
export interface TeamItem {
  id: string;
  ministryId: string;
  ministryName: string;
  name: string;
  description: string | null;
  members: TeamMemberItem[];
}
export interface TeamApplyResult {
  added: { memberId: string; name: string; roleName: string }[];
  skipped: { memberId: string; name: string; reason: string }[];
}

export type SwapState = "OPEN" | "WAITING_APPROVAL" | "ACCEPTED" | "CANCELLED" | "EXPIRED";
export interface SwapItem {
  id: string;
  status: string;
  state: SwapState;
  reason: string | null;
  createdAt: string;
  resolvedAt: string | null;
  eventId: string;
  eventName: string;
  date: string;
  time: string;
  ministryName: string;
  roleName: string;
  slotId: string;
  requestedBy: string;
  suggested: string | null;
  replacement: string | null;
}
export interface MySwapItem {
  id: string;
  requestedBy: string;
  eventName: string;
  date: string;
  time: string;
  roleName: string;
  reason: string | null;
  suggestedToMe: boolean;
}
export interface SwapCandidate {
  memberId: string;
  name: string;
  priority: number | null;
}

export interface CheckinEvent {
  id: string;
  name: string;
  time: string;
  total: number;
  present: number;
  checkedOut: number;
}
export interface CheckinRow {
  id: string;
  memberId: string;
  name: string;
  ministryName: string;
  roleName: string;
  status: VolunteeringStatus;
  checkinAt: string | null;
  checkoutAt: string | null;
}

export interface ReportCounts {
  scheduled: number;
  confirmed: number;
  pending: number;
  declined: number;
  swaps: number;
  present: number;
  absent: number;
}
export interface VolunteerReportRow extends ReportCounts {
  memberId: string;
  name: string;
}
export interface MinistryReportRow extends ReportCounts {
  ministryId: string;
  name: string;
  volunteers: number;
}
export interface HistoryItem {
  id: string;
  kind: string;
  description: string;
  actorName: string | null;
  createdAt: string;
}

export interface PublicConfirm {
  churchName: string;
  memberName: string;
  eventName: string;
  date: string;
  time: string;
  location: string | null;
  ministryName: string;
  roleName: string;
  instructions: string | null;
  status: VolunteeringStatus;
  past: boolean;
  canConfirm: boolean;
  canDecline: boolean;
  hint: string | null;
}
