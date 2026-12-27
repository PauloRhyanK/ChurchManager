import { EyeOff } from "lucide-react";
import { IconButton, type IconButtonProps } from "@/components/kit";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EXCLUSION_LABEL, EXCLUSIONS } from "../labels";
import type { AlbumExclusion } from "../types";

interface ReasonMenuProps extends Pick<IconButtonProps, "disabled" | "className"> {
  onPick: (reason: AlbumExclusion) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** Botão "Fora da oferta", que pergunta o motivo. */
export function ReasonMenu({ onPick, open, onOpenChange, ...button }: ReasonMenuProps) {
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <IconButton icon={EyeOff} label="Fora da oferta" {...button} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center">
        <DropdownMenuLabel>Por que sai da oferta?</DropdownMenuLabel>
        {EXCLUSIONS.map((reason) => (
          <DropdownMenuItem key={reason} onSelect={() => onPick(reason)}>
            {EXCLUSION_LABEL[reason]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
