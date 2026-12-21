import { lazy, Suspense } from "react";
import type { FaceIdentifyDialogProps } from "./FaceIdentifyDialog";

export type { FaceIdentifyDialogProps } from "./FaceIdentifyDialog";
export type { IdentifiedInfo, IdentifiedMember } from "./FaceIdentifyPanel";
export { faceApi, type FaceUseBody, type IdentifyResult } from "./face-api";

const Lazy = lazy(() => import("./FaceIdentifyDialog").then((m) => ({ default: m.FaceIdentifyDialog })));

/**
 * Contrato para Escalas, Células e eventos (a Human só é baixada ao abrir):
 * `<FaceIdentifyDialog open onOpenChange onIdentified={(m, info) => ...} candidates? continuous? />`.
 * Carregamento preguiçoso: o diálogo e a câmera só entram no bundle ao abrir.
 */
export function FaceIdentifyDialog(props: FaceIdentifyDialogProps) {
  if (!props.open) return null;
  return (
    <Suspense fallback={null}>
      <Lazy {...props} />
    </Suspense>
  );
}
