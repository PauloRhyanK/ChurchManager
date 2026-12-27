import { usePermissions } from "@/features/access/hooks/use-permissions";

/** Espelha o `mediaAccess` da API: quem pode o quê no módulo Mídia (administrador tem tudo). */
export function useMediaAccess(): { canView: boolean; isTeam: boolean; isAdmin: boolean; isPhotos: boolean } {
  const { can } = usePermissions();
  return {
    canView: can("MEDIA", "VIEW") || can("MEDIA_ADMIN", "VIEW") || can("MEDIA_PHOTOS", "VIEW"),
    isTeam: can("MEDIA", "EDIT"),
    isAdmin: can("MEDIA_ADMIN", "EDIT"),
    isPhotos: can("MEDIA_PHOTOS", "EDIT"),
  };
}
