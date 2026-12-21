export type Paged<T> = { items: T[]; page: number; limit: number; total: number };

export type ScalePeriod = "MORNING" | "AFTERNOON" | "EVENING";
export type RoleStatus = "PENDING_VALIDATION" | "VALIDATED";
export type Periodicity =
  | "DAILY" | "WEEKLY" | "BIWEEKLY" | "TRIWEEKLY"
  | "EVERY_28_DAYS" | "EVERY_35_DAYS" | "EVERY_42_DAYS" | "EVERY_49_DAYS"
  | "MONTHLY" | "QUARTERLY";
export type VolunteeringStatus =
  | "NOT_NOTIFIED" | "PENDING" | "CONFIRMED" | "DECLINED" | "SWAP_REQUESTED" | "PRESENT" | "CHECKED_OUT";
export type EventStatus = "EMPTY" | "DRAFT" | "DONE";

export interface MinistryRole {
  id: string;
  name: string;
  areaId: string | null;
  instructions: string | null;
  isGeneric: boolean;
  active: boolean;
  volunteers: number;
}
export interface MinistryItem {
  id: string;
  name: string;
  description: string | null;
  leaders: { memberId: string; name: string }[];
  areas: { id: string; name: string }[];
  roles: MinistryRole[];
}

export interface VolunteerRole {
  roleId: string;
  roleName: string;
  ministryId: string;
  status: RoleStatus;
  priority: number;
}
export interface VolunteerListItem {
  memberId: string;
  name: string;
  email: string | null;
  phone: string | null;
  roles: VolunteerRole[];
  hasAvailability: boolean;
  upcomingBlocks: number;
}
export interface AvailabilityCell {
  weekday: number;
  period: ScalePeriod;
}
export interface BlockItem {
  id: string;
  from: string;
  to: string;
  reason: string | null;
}
export interface VolunteerDetail {
  memberId: string;
  name: string;
  email: string | null;
  phone: string | null;
  roles: VolunteerRole[];
  availability: AvailabilityCell[];
  blocks: BlockItem[];
}

export interface EventSlot {
  slotId: string;
  roleId: string;
  roleName: string;
  min: number;
  max: number;
  filled: number;
}
export interface EventMinistry {
  ministryId: string;
  name: string;
  scheduleId: string;
  needed: number;
  filled: number;
  notNotified: number;
  notifiedAt: string | null;
  slots: EventSlot[];
}
export interface ScaleEventItem {
  id: string;
  name: string;
  description: string | null;
  date: string;
  time: string;
  endTime: string | null;
  startsAt: string;
  location: string | null;
  worshipServiceId: string | null;
  eventId: string | null;
  seriesId: string | null;
  periodicity: Periodicity | null;
  repeatUntil: string | null;
  status: EventStatus;
  ministries: EventMinistry[];
}
export interface EventSources {
  worshipServices: { id: string; name: string; date: string; time: string; used: boolean }[];
  events: { id: string; name: string; date: string; time: string | null; used: boolean }[];
}

export interface GridVolunteer {
  id: string;
  memberId: string;
  name: string;
  status: VolunteeringStatus;
  warnings: string[];
  autoAssigned: boolean;
}
export interface GridCell {
  slotId: string;
  min: number;
  max: number;
  volunteers: GridVolunteer[];
}
export interface GridData {
  ministry: { id: string; name: string };
  settings: { autoConfirm: boolean };
  rows: { roleId: string; name: string; areaName: string | null; isGeneric: boolean }[];
  events: {
    id: string;
    name: string;
    date: string;
    time: string;
    startsAt: string;
    worshipServiceId: string | null;
    seriesId: string | null;
    scheduleId: string | null;
    notifiedAt: string | null;
    cells: Record<string, GridCell>;
  }[];
}
export interface Warning {
  code: string;
  message: string;
}
export interface Candidate {
  memberId: string;
  name: string;
  hasRole: boolean;
  priority: number | null;
  warnings: Warning[];
}
export type AssignResult =
  | { ok: true; id: string }
  | { ok: false; needsConfirmation: true; warnings: Warning[] };
export interface NotifyResult {
  notified: number;
  autoConfirmed: boolean;
  panelUrl: string;
  members: { memberId: string; name: string; phone: string | null; hasEmail: boolean; emailed: boolean; text: string }[];
}

export interface MyScheduleItem {
  id: string;
  status: VolunteeringStatus;
  eventName: string;
  date: string;
  time: string;
  location: string | null;
  ministryName: string;
  roleName: string;
  instructions: string | null;
  canConfirm: boolean;
  canDecline: boolean;
  canSwap: boolean;
  declineHint: string | null;
}
export type MineResponse =
  | { linked: false }
  | { linked: true; member: { id: string; name: string }; items: MyScheduleItem[]; availability: AvailabilityCell[]; blocks: BlockItem[] };

export interface SettingsValues {
  autoConfirm: boolean;
  swapAllowed: boolean;
  swapDeadlineDays: number;
  maxDaysPerWeek: number;
  blockOnWeeklyLimit: boolean;
  requireRoleValidation: boolean;
  oneSchedulePerDay: boolean;
  notifyLeadersOnSwap: boolean;
  swapRequiresApproval: boolean;
}
export interface MinistrySettingsRow {
  ministryId: string;
  name: string;
  autoConfirm: boolean | null;
  swapAllowed: boolean | null;
  swapDeadlineDays: number | null;
  maxDaysPerWeek: number | null;
  requireRoleValidation: boolean | null;
  oneSchedulePerDay: boolean | null;
  swapRequiresApproval: boolean | null;
}
export interface SettingsOverview {
  tenant: SettingsValues;
  ministries: MinistrySettingsRow[];
}
