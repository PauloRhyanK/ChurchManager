import { zodResolver } from "@hookform/resolvers/zod";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { EmptyState, FormRow, IconButton } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { mediaApi } from "../../api";
import { AssetPicker } from "../../library/AssetPicker";
import { photosApi, photosErrorMessage } from "../api";
import { OfferSettingsFields, offerSettingsShape } from "../offer/OfferSettingsFields";
import { photoKeys, type PhotoSettings, type WatermarkValues } from "../types";

const PREVIEW_DELAY_MS = 400;
const OPACITY = { min: 10, max: 60 };
const DAYS = { min: 7, max: 365 };
const daysMessage = `De ${DAYS.min} a ${DAYS.max} dias.`;

const emailLines = (text: string) => text.split("\n").map((e) => e.trim()).filter(Boolean);
const schema = z.object({
  watermarkText: z.string().max(60, "Até 60 caracteres."),
  watermarkAssetId: z.string().nullable(),
  watermarkOpacity: z.number(),
  offerDays: z.coerce.number({ invalid_type_error: daysMessage }).int(daysMessage).min(DAYS.min, daysMessage).max(DAYS.max, daysMessage),
  emails: z
    .string()
    .refine((text) => emailLines(text).every((e) => z.string().email().safeParse(e).success), "Há e-mail inválido.")
    .refine((text) => emailLines(text).length <= 20, "Até 20 e-mails."),
  ...offerSettingsShape,
});
type Values = z.infer<typeof schema>;

/** Aba "Fotos do culto" das configurações: marca d'água, prazo de guarda, oferta e e-mails avisados. */
export function PhotoSettingsTab() {
  const q = useQuery({ queryKey: photoKeys.settings, queryFn: photosApi.settings });
  if (q.isPending) return <Skeleton className="h-96 rounded-xl" />;
  if (q.isError) {
    return (
      <EmptyState
        title={photosErrorMessage(q.error)}
        action={
          <Button variant="outline" onClick={() => void q.refetch()}>
            Tentar de novo
          </Button>
        }
      />
    );
  }
  return <SettingsForm settings={q.data} />;
}

function SettingsForm({ settings }: { settings: PhotoSettings }) {
  const qc = useQueryClient();
  const [picking, setPicking] = useState(false);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      watermarkText: settings.watermarkText ?? "",
      watermarkAssetId: settings.watermarkAssetId,
      watermarkOpacity: settings.watermarkOpacity,
      offerDays: settings.offerDays,
      emails: settings.notifyEmails.join("\n"),
      contributionText: settings.contributionText ?? "",
      lastDaysNotice: settings.lastDaysNotice,
    },
  });
  const [watermarkText, watermarkAssetId, watermarkOpacity] = form.watch(["watermarkText", "watermarkAssetId", "watermarkOpacity"]);
  const preview = useWatermarkPreview({ watermarkText, watermarkAssetId, watermarkOpacity });
  const logo = useQuery({
    queryKey: ["media", "asset", watermarkAssetId],
    queryFn: () => mediaApi.getAsset(watermarkAssetId!),
    enabled: watermarkAssetId !== null,
    retry: false,
  });

  const save = useMutation({
    mutationFn: (v: Values) =>
      photosApi.saveSettings({
        watermarkText: v.watermarkText,
        watermarkAssetId: v.watermarkAssetId,
        watermarkOpacity: v.watermarkOpacity,
        offerDays: v.offerDays,
        notifyEmails: emailLines(v.emails),
        contributionText: v.contributionText,
        lastDaysNotice: v.lastDaysNotice,
      }),
    onSuccess: (data) => {
      qc.setQueryData(photoKeys.settings, data);
      toast.success("Configurações salvas.", {
        description: "As prévias já feitas não mudam. Use Refazer marca d'água no álbum.",
      });
    },
    onError: (err) => toast.error(photosErrorMessage(err)),
  });

  return (
    <Form {...form}>
      <form className="max-w-4xl space-y-8" onSubmit={form.handleSubmit((v) => save.mutate(v))}>
        <section className="space-y-4">
          <h2 className="font-semibold">Marca d'água</h2>
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-4">
              <FormRow
                control={form.control}
                name="watermarkText"
                label="Texto"
                description={watermarkAssetId ? "Com logo, o texto não aparece." : "Vazio usa o nome da igreja."}
              >
                {(field) => <Input maxLength={60} disabled={watermarkAssetId !== null} {...field} />}
              </FormRow>
              <div className="space-y-1.5">
                <Label>Logo</Label>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" className="min-w-0 gap-2" onClick={() => setPicking(true)}>
                    <ImagePlus className="h-4 w-4 flex-none" aria-hidden="true" />
                    <span className="truncate">
                      {watermarkAssetId ? (logo.data?.title ?? "Logo escolhido") : "Escolher no acervo"}
                    </span>
                  </Button>
                  {watermarkAssetId && (
                    <IconButton icon={X} label="Tirar o logo" onClick={() => form.setValue("watermarkAssetId", null)} />
                  )}
                </div>
                {preview.isError ? (
                  <p role="alert" className="text-sm font-medium text-destructive">
                    {photosErrorMessage(preview.error)}
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">PNG com fundo transparente.</p>
                )}
              </div>
              <FormRow control={form.control} name="watermarkOpacity" label={`Opacidade: ${watermarkOpacity}%`}>
                {(field) => (
                  <Slider
                    aria-label="Opacidade"
                    min={OPACITY.min}
                    max={OPACITY.max}
                    step={5}
                    value={[field.value]}
                    onValueChange={([value]) => field.onChange(value)}
                  />
                )}
              </FormRow>
            </div>
            <div className="aspect-[3/2] overflow-hidden rounded-xl border bg-muted">
              {preview.data && !preview.isError && (
                <img src={preview.data.dataUrl} alt="Prévia da marca d'água" className="h-full w-full object-cover" />
              )}
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <h2 className="font-semibold">Prazo de guarda</h2>
          <FormRow
            control={form.control}
            name="offerDays"
            label="Dias depois de concluir a curadoria"
            description="Quando o prazo vence, o álbum encerra sozinho: as fotos que não são destaque nem foram liberadas são apagadas. Os e-mails avisados recebem uma mensagem antes."
          >
            {(field) => <Input type="number" inputMode="numeric" min={DAYS.min} max={DAYS.max} className="w-32" {...field} />}
          </FormRow>
        </section>

        <OfferSettingsFields control={form.control} />

        <section className="space-y-4">
          <h2 className="font-semibold">E-mails avisados</h2>
          <FormRow control={form.control} name="emails" label="Um por linha">
            {(field) => <Textarea rows={3} {...field} />}
          </FormRow>
        </section>

        <div className="flex justify-end">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? "Salvando…" : "Salvar"}
          </Button>
        </div>
      </form>
      <AssetPicker
        open={picking}
        onClose={() => setPicking(false)}
        onPick={([asset]) => asset && form.setValue("watermarkAssetId", asset.id)}
      />
    </Form>
  );
}

/** Prévia com os valores do formulário, refeita 400 ms depois da última mudança. */
function useWatermarkPreview({ watermarkText, watermarkAssetId, watermarkOpacity }: WatermarkValues) {
  const [values, setValues] = useState<WatermarkValues>({ watermarkText, watermarkAssetId, watermarkOpacity });
  useEffect(() => {
    const timer = setTimeout(() => setValues({ watermarkText, watermarkAssetId, watermarkOpacity }), PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [watermarkText, watermarkAssetId, watermarkOpacity]);
  return useQuery({
    queryKey: [...photoKeys.settings, "preview", values],
    queryFn: () => photosApi.previewWatermark(values),
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: Infinity,
  });
}
