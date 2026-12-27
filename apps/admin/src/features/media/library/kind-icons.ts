import { FileText, Film, Image, Music, Palette, Stamp, type LucideIcon } from "lucide-react";
import type { MediaAssetKind } from "../types";

/** Ícone de cada tipo de arquivo (cartão e detalhe do acervo). */
export const KIND_ICONS: Record<MediaAssetKind, LucideIcon> = {
  PHOTO: Image,
  VIDEO: Film,
  ARTWORK: Palette,
  BRAND: Stamp,
  DOCUMENT: FileText,
  AUDIO: Music,
};
