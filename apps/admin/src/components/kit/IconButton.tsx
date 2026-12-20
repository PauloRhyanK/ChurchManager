import type { LucideIcon } from "lucide-react";
import { forwardRef } from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface IconButtonProps extends Omit<ButtonProps, "children" | "aria-label"> {
  icon: LucideIcon;
  /** Texto da dica ao passar o mouse e do leitor de tela. */
  label: string;
  /** Lado da dica. Padrão: em cima. */
  tooltipSide?: "top" | "bottom" | "left" | "right";
}

/** Botão só de ícone, com dica ao passar o mouse. O padrão para ações de linha e de cabeçalho. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    { icon: Icon, label, tooltipSide = "top", variant = "ghost", size = "icon", className, type = "button", ...props },
    ref,
  ) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          ref={ref}
          type={type}
          variant={variant}
          size={size}
          aria-label={label}
          className={cn(size === "icon" && "h-9 w-9", className)}
          {...props}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide}>{label}</TooltipContent>
    </Tooltip>
  ),
);
IconButton.displayName = "IconButton";
