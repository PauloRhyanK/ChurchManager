import {
  CalendarDays,
  Captions,
  Cctv,
  Clapperboard,
  Image,
  LampCeiling,
  Lightbulb,
  ListMusic,
  Orbit,
  Presentation,
  QrCode,
  SlidersHorizontal,
  Timer,
  Video,
  Volume2,
  type LucideIcon,
} from "lucide-react";
import type { PonteAction, PonteActionType } from "../../../api/worship-api";
import type { ActionTone } from "../../../lib/actions";

export const ACTION_ICON: Record<PonteActionType, LucideIcon> = {
  luz: Lightbulb,
  templo: LampCeiling,
  movimento: Orbit,
  midia: Clapperboard,
  telao: Presentation,
  camera: Video,
  ptz: Cctv,
  letras: Captions,
  som: SlidersHorizontal,
  abrir: ListMusic,
  cronometro: Timer,
  agenda: CalendarDays,
  pix: QrCode,
};

/** Ícone do botão e da etiqueta de áudio. */
export const AUDIO_ICON: LucideIcon = Volume2;

/** O ícone de uma ação já escolhida (imagem e áudio têm o seu). */
export const iconOf = (a: PonteAction): LucideIcon =>
  a.tipo === "midia" && a.de === "imagem" ? Image : a.tipo === "midia" && a.de === "audio" ? AUDIO_ICON : ACTION_ICON[a.tipo];

/** Classes da etiqueta e do ícone de cada cor. */
export const TONE_CLASS: Record<ActionTone, string> = {
  amber: "bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200",
  blue: "bg-sky-100 text-sky-900 dark:bg-sky-950/50 dark:text-sky-200",
  neutral: "bg-muted text-muted-foreground",
};
