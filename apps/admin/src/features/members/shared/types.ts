import { Ban, CheckCircle2, Cross, Eye, HandHeart, UserMinus, Users } from "lucide-react";
import type { StatusMap } from "@/components/kit";

export type MemberStatus = "VISITOR" | "ATTENDEE" | "MEMBER" | "INACTIVE" | "REMOVED" | "DECEASED";
export type MemberSex = "MALE" | "FEMALE";
export type MaritalStatus = "SINGLE" | "MARRIED" | "STABLE_UNION" | "DIVORCED" | "WIDOWED";
export type AdmissionType = "BAPTISM" | "TRANSFER" | "ACCLAMATION" | "PROFESSION_OF_FAITH" | "RECONCILIATION";
export type RelationType = "SPOUSE" | "PARENT" | "CHILD" | "SIBLING" | "GRANDPARENT" | "GRANDCHILD" | "GUARDIAN" | "OTHER";
export type ConsentPurpose = "REGISTRATION" | "IMAGE" | "BIOMETRICS" | "COMMUNICATION" | "PHOTO_SEARCH";
export type FieldType = "TEXT" | "NUMBER" | "DATE" | "BOOLEAN" | "SELECT";

export const MEMBER_STATUS: StatusMap<MemberStatus> = {
  VISITOR: { label: "Visitante", tone: "info", icon: Eye },
  ATTENDEE: { label: "Congregado", tone: "primary", icon: Users },
  MEMBER: { label: "Membro", tone: "success", icon: CheckCircle2 },
  INACTIVE: { label: "Inativo", tone: "warning", icon: UserMinus },
  REMOVED: { label: "Desligado", tone: "danger", icon: Ban },
  DECEASED: { label: "Falecido", tone: "neutral", icon: Cross },
};

export const STATUS_OPTIONS = (Object.keys(MEMBER_STATUS) as MemberStatus[]).map((value) => ({
  value,
  label: MEMBER_STATUS[value].label,
}));

export const SEX_OPTIONS = [
  { value: "MALE", label: "Masculino" },
  { value: "FEMALE", label: "Feminino" },
];

export const MARITAL_OPTIONS = [
  { value: "SINGLE", label: "Solteiro(a)" },
  { value: "MARRIED", label: "Casado(a)" },
  { value: "STABLE_UNION", label: "União estável" },
  { value: "DIVORCED", label: "Divorciado(a)" },
  { value: "WIDOWED", label: "Viúvo(a)" },
];

export const ADMISSION_OPTIONS = [
  { value: "BAPTISM", label: "Batismo" },
  { value: "TRANSFER", label: "Transferência" },
  { value: "ACCLAMATION", label: "Aclamação" },
  { value: "PROFESSION_OF_FAITH", label: "Profissão de fé" },
  { value: "RECONCILIATION", label: "Reconciliação" },
];

export const RELATION_OPTIONS = [
  { value: "SPOUSE", label: "Cônjuge" },
  { value: "PARENT", label: "Pai / mãe" },
  { value: "CHILD", label: "Filho(a)" },
  { value: "SIBLING", label: "Irmão(ã)" },
  { value: "GRANDPARENT", label: "Avô / avó" },
  { value: "GRANDCHILD", label: "Neto(a)" },
  { value: "GUARDIAN", label: "Responsável" },
  { value: "OTHER", label: "Outro" },
];

export const PURPOSE_LABEL: Record<ConsentPurpose, string> = {
  REGISTRATION: "Cadastro",
  IMAGE: "Uso de imagem",
  BIOMETRICS: "Dados faciais",
  COMMUNICATION: "Comunicação",
  PHOTO_SEARCH: "Encontrar minhas fotos",
};

export const PURPOSE_HINT: Record<ConsentPurpose, string> = {
  REGISTRATION: "Guardar e usar os dados pessoais no cadastro da igreja.",
  IMAGE: "Usar fotos e vídeos da pessoa nas mídias da igreja.",
  BIOMETRICS: "Guardar dados do rosto para identificar a pessoa. Revogar apaga tudo.",
  COMMUNICATION: "Enviar avisos por telefone, WhatsApp e e-mail.",
  PHOTO_SEARCH: "Usar uma foto do rosto para encontrar as fotos dos cultos. Revogar apaga a foto e as buscas.",
};

export const METHOD_OPTIONS = [
  { value: "IN_PERSON", label: "Presencial" },
  { value: "DOCUMENT", label: "Termo assinado" },
  { value: "SELF_SERVICE", label: "Pela própria pessoa" },
];

export const TIMELINE_ICON_KIND: Record<string, string> = {
  CREATED: "Cadastro",
  STATUS_CHANGED: "Situação",
  CONVERSION: "Conversão",
  BAPTISM: "Batismo",
  ADMISSION: "Admissão",
  MINISTRY_JOINED: "Ministério",
  MINISTRY_LEFT: "Ministério",
  CONSENT_GRANTED: "Privacidade",
  CONSENT_REVOKED: "Privacidade",
  FACE_ENROLLED: "Dados faciais",
  FACE_REMOVED: "Dados faciais",
  MERGED: "Unificação",
  NOTE: "Anotação",
};

export const OK_ICON = HandHeart;

export interface MemberListItem {
  id: string;
  fullName: string;
  socialName: string | null;
  status: MemberStatus;
  photoUrl: string | null;
  phone: string | null;
  phoneIsWhatsapp: boolean;
  birthDate: string | null;
  conversionDate: string | null;
  registrationNumber: number | null;
  createdAt: string;
  archivedAt: string | null;
  branch: { id: string; name: string } | null;
  title: { id: string; name: string } | null;
}

export interface MemberStats {
  total: number;
  byStatus: Record<MemberStatus, number>;
  newThisMonth: number;
  visitorsLast30Days: number;
  newConvertsLast90Days: number;
}

export interface MemberRelationship {
  id: string;
  type: RelationType;
  relatedName: string | null;
  related: { id: string; fullName: string; status: MemberStatus; photoUrl: string | null } | null;
}

export interface MemberMinistryItem {
  id: string;
  ministryId: string;
  ministryName: string;
  roleName: string | null;
  isLeader: boolean;
  joinedAt: string | null;
}

export interface MemberDetail {
  id: string;
  fullName: string;
  socialName: string | null;
  cpf: string | null;
  cpfMasked: boolean;
  rg: string | null;
  birthDate: string | null;
  sex: MemberSex | null;
  maritalStatus: MaritalStatus | null;
  weddingDate: string | null;
  email: string | null;
  phone: string | null;
  phoneIsWhatsapp: boolean;
  zipCode: string | null;
  street: string | null;
  streetNumber: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
  photoUrl: string | null;
  status: MemberStatus;
  statusChangedAt: string | null;
  statusReason: string | null;
  registrationNumber: number | null;
  branchId: string | null;
  titleId: string | null;
  branch: { id: string; name: string } | null;
  title: { id: string; name: string } | null;
  conversionDate: string | null;
  waterBaptismDate: string | null;
  waterBaptismChurch: string | null;
  holySpiritBaptismDate: string | null;
  membershipDate: string | null;
  admissionType: AdmissionType | null;
  originChurch: string | null;
  occupation: string | null;
  education: string | null;
  howFoundChurch: string | null;
  adminNotes: string | null;
  archivedAt: string | null;
  createdAt: string;
  customFields: Record<string, string | number | boolean>;
  ministries: MemberMinistryItem[];
  relationships: MemberRelationship[];
  consents: { id: string; purpose: ConsentPurpose; termVersion: string; method: string; grantedAt: string; collectedBy: string | null }[];
  hasFaceProfile: boolean;
  linkedUser: { id: string; name: string | null; email: string } | null;
  /** Conta do site ligada à ficha. A API não diz qual é. */
  siteAccount: { linked: boolean; linkedAt: string | null };
}

export interface ConsentRecord {
  id: string;
  purpose: ConsentPurpose;
  termVersion: string;
  termText: string;
  method: string;
  grantedAt: string;
  collectedBy: string | null;
  revokedAt: string | null;
  revokedReason: string | null;
  active: boolean;
}

export interface TimelineItem {
  id: string;
  kind: string;
  title: string;
  description: string | null;
  occurredAt: string;
  createdByName: string | null;
}

export interface MemberTitle {
  id: string;
  name: string;
  active: boolean;
  sortOrder: number;
  membersCount?: number;
}

export interface FieldDefinition {
  id: string;
  key: string;
  label: string;
  type: FieldType;
  options: string[] | null;
  required: boolean;
  active: boolean;
  sortOrder: number;
}

export interface ConsentTerm {
  purpose: ConsentPurpose;
  label: string;
  version: string;
  text: string;
  custom: boolean;
}

export interface LookupMember {
  id: string;
  name: string;
  fullName: string;
  status: MemberStatus;
  photoUrl: string | null;
}

export const memberKeys = {
  all: ["members"] as const,
  list: ["members", "list"] as const,
  stats: ["members", "stats"] as const,
  detail: (id: string) => ["members", "detail", id] as const,
  timeline: (id: string) => ["members", "timeline", id] as const,
  consents: (id: string) => ["members", "consents", id] as const,
  titles: ["members", "settings", "titles"] as const,
  fields: ["members", "settings", "fields"] as const,
  terms: ["members", "settings", "terms"] as const,
};
