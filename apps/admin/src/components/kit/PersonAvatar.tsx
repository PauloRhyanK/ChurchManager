import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { initialsOf } from "@/lib/format";
import { cn } from "@/lib/utils";

export type PersonAvatarSize = "xs" | "sm" | "md" | "lg" | "xl";

const sizeClass: Record<PersonAvatarSize, string> = {
  xs: "h-6 w-6 text-[10px]",
  sm: "h-8 w-8 text-xs",
  md: "h-10 w-10 text-sm",
  lg: "h-14 w-14 text-base",
  xl: "h-24 w-24 text-2xl",
};

const fallbackTones = [
  "bg-primary/10 text-primary",
  "bg-sky-100 text-sky-700",
  "bg-emerald-100 text-emerald-700",
  "bg-amber-100 text-amber-700",
  "bg-rose-100 text-rose-700",
  "bg-violet-100 text-violet-700",
];

function toneFor(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return fallbackTones[hash % fallbackTones.length];
}

export interface PersonAvatarProps {
  name: string;
  /** URL da foto (assinada, quando vier do storage privado). Sem foto, mostra as iniciais. */
  photoUrl?: string | null;
  size?: PersonAvatarSize;
  className?: string;
}

/** Foto da pessoa ou as iniciais sobre uma cor estável por nome. */
export function PersonAvatar({ name, photoUrl, size = "md", className }: PersonAvatarProps) {
  return (
    <Avatar className={cn(sizeClass[size], className)}>
      {photoUrl && <AvatarImage src={photoUrl} alt={name} className="object-cover" />}
      <AvatarFallback className={cn("font-medium", toneFor(name))} aria-label={name}>
        {initialsOf(name)}
      </AvatarFallback>
    </Avatar>
  );
}
