import { Camera, Layers, Megaphone, Workflow } from "lucide-react";
import type { EntityTab } from "@/components/kit/EntityTabs";
import { PhotoSettingsTab } from "../photos/settings/PhotoSettingsTab";
import { BriefingTab } from "./BriefingTab";
import { PieceTypesTab } from "./PieceTypesTab";
import { RulesTab } from "./rules/RulesTab";

/** Abas de `/midia/configuracoes`. As etapas seguintes acrescentam uma linha cada. */
export function mediaSettingsTabs(canEdit: boolean): EntityTab[] {
  return [
    { value: "tipos", label: "Tipos de peça", icon: Layers, content: <PieceTypesTab canEdit={canEdit} /> },
    { value: "briefing", label: "Briefing", icon: Megaphone, content: <BriefingTab canEdit={canEdit} /> },
    { value: "fotos", label: "Fotos do culto", icon: Camera, content: <PhotoSettingsTab />, hidden: !canEdit },
    { value: "regras", label: "Regras", icon: Workflow, content: <RulesTab canEdit={canEdit} /> },
  ];
}
