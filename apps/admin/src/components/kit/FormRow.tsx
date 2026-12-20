import type { ReactNode } from "react";
import type { Control, ControllerRenderProps, FieldPath, FieldValues } from "react-hook-form";
import { FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { cn } from "@/lib/utils";

export interface FormRowProps<TValues extends FieldValues, TName extends FieldPath<TValues>> {
  control: Control<TValues>;
  name: TName;
  label: string;
  /** Dica curta abaixo do campo. */
  description?: string;
  className?: string;
  /** O campo; recebe `value`, `onChange`, `onBlur`, `name` e `ref` para espalhar. */
  children: (field: ControllerRenderProps<TValues, TName>) => ReactNode;
}

/** Rótulo + campo + mensagem de erro, ligado ao react-hook-form. */
export function FormRow<TValues extends FieldValues, TName extends FieldPath<TValues>>({
  control,
  name,
  label,
  description,
  className,
  children,
}: FormRowProps<TValues, TName>) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={cn("space-y-1.5", className)}>
          <FormLabel>{label}</FormLabel>
          <FormControl>{children(field)}</FormControl>
          {description && <FormDescription>{description}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
