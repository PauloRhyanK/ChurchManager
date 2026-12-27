import { CheckCircle2, Clock, Ban } from "lucide-react";
import type { StatusMap } from "@/components/kit";

export interface FaceBox {
  /** Frações de 0 a 1 do lado da foto. */
  left: number;
  top: number;
  width: number;
  height: number;
}

export type EnrollmentStatus = "PENDING_REVIEW" | "ACTIVE" | "REJECTED";
export type EnrollmentSource = "PANEL" | "SITE";
export type RecognitionStatus = "INDEXING" | "MATCHING" | "DONE" | "FAILED" | "PURGED";
export type MatchStatus = "PENDING" | "CONFIRMED" | "REJECTED";
export type MatchDecision = "CONFIRM" | "REJECT";
export type ConsentMethod = "IN_PERSON" | "DOCUMENT";

type PersonRef = { id: string; name: string };
export type PersonWithFace = PersonRef & { referenceUrl: string | null };

export interface FaceEnrollment {
  id: string;
  member: PersonRef & { photoUrl: string | null };
  source: EnrollmentSource;
  status: EnrollmentStatus;
  /** URL assinada de 5 minutos. */
  referenceUrl: string | null;
  consent: { id: string; termVersion: string; method: string; grantedAt: string } | null;
  capturedBy: PersonRef | null;
  reviewedBy?: PersonRef | null;
  rejectReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PersonLookupItem extends PersonRef {
  photoUrl: string | null;
  isMinor: boolean;
  hasBirthDate: boolean;
  enrollmentStatus: EnrollmentStatus | null;
}

export interface Recognition {
  status: RecognitionStatus;
  engine: string;
  photos: { total: number; indexed: number; failed: number };
  faces: { indexed: number; minorsSkipped: number };
  members: { total: number; searched: number };
  people: number;
  pending: number;
  autoExcluded: number;
  engineCalls: number;
  startedAt: string;
  finishedAt: string | null;
  indexExpiresAt: string;
  purgedAt: string | null;
  purgeReason: string | null;
}

export interface AlbumPerson {
  member: PersonWithFace;
  confirmed: number;
  pending: number;
}

export interface MatchItem {
  id: string;
  status: MatchStatus;
  source: "ENGINE" | "MANUAL";
  similarityBand: "HIGH" | "MEDIUM" | null;
  member: PersonWithFace;
  photo: { id: string; webUrl: string | null; width: number | null; height: number | null };
  face: { id: string; box: FaceBox } | null;
  /** Outras pessoas ligadas ao mesmo rosto. */
  conflictWith: { id: string; member: PersonRef }[];
}

export type PhotoPerson = { id: string; status: MatchStatus; source: "ENGINE" | "MANUAL"; member: PersonRef };
export interface PhotoFaces {
  faces: { id: string; box: FaceBox; minor: boolean; people: PhotoPerson[] }[];
  /** Ligações sem caixa. */
  others: PhotoPerson[];
}

export const ENROLLMENT_STATUS: StatusMap<EnrollmentStatus> = {
  PENDING_REVIEW: { label: "Em conferência", tone: "warning", icon: Clock },
  ACTIVE: { label: "Ativo", tone: "success", icon: CheckCircle2 },
  REJECTED: { label: "Recusado", tone: "neutral", icon: Ban },
};
export const ENROLLMENT_SOURCE_LABEL: Record<EnrollmentSource, string> = { PANEL: "Painel", SITE: "Site" };

export const faceKeys = {
  engine: ["media", "photos", "face-engine"] as const,
  term: ["media", "photos", "face-term"] as const,
  lookup: ["media", "photos", "people-lookup"] as const,
  enrollments: ["media", "photos", "face-enrollments"] as const,
  /** Tudo do reconhecimento de um álbum. */
  album: (id: string) => ["media", "photos", "album-faces", id] as const,
  recognition: (id: string) => ["media", "photos", "album-faces", id, "recognition"] as const,
  people: (id: string) => ["media", "photos", "album-faces", id, "people"] as const,
  matches: (id: string) => ["media", "photos", "album-faces", id, "matches"] as const,
  photo: (id: string, photoId: string) => ["media", "photos", "album-faces", id, "photo", photoId] as const,
};
