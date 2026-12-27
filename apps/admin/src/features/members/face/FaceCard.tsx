import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ScanFace, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog, StatusBadge } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/format";
import { memberKeys, type MemberDetail } from "../shared/types";
import { faceApi, faceKeys } from "./face-api";
import { FaceEnrollDialog } from "./FaceEnrollDialog";

/** Dados faciais na aba Privacidade: indicador, cadastro e exclusão. */
export function FaceCard({ member, canEdit, hasConsent }: { member: MemberDetail; canEdit: boolean; hasConsent: boolean }) {
  const qc = useQueryClient();
  const [enrolling, setEnrolling] = useState(false);
  const [removing, setRemoving] = useState(false);
  const status = useQuery({ queryKey: faceKeys.status(member.id), queryFn: () => faceApi.status(member.id) });
  const s = status.data;

  const remove = useMutation({
    mutationFn: () => faceApi.remove(member.id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: memberKeys.all });
      void qc.invalidateQueries({ queryKey: faceKeys.status(member.id) });
      toast.success("Dados faciais apagados.");
    },
  });

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <ScanFace className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Rosto cadastrado
        </CardTitle>
        {s?.enrolled ? <StatusBadge label="Cadastrado" tone="success" icon={ScanFace} /> : <StatusBadge label="Sem rosto" tone="neutral" />}
      </CardHeader>
      <CardContent className="space-y-2">
        {s?.enrolled ? (
          <>
            <p className="text-xs">
              Coletado em {formatDate(s.enrolledAt as string)}
              {s.enrolledBy ? ` por ${s.enrolledBy}` : ""} · {s.sampleCount} fotos
            </p>
            {s.samples && s.samples.some((x) => x.url) && (
              <div className="flex gap-2">
                {s.samples.map((x) =>
                  x.url ? <img key={x.id} src={x.url} alt="Foto de referência" className="h-12 w-12 rounded-md object-cover" /> : null,
                )}
              </div>
            )}
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            {s && !s.adult
              ? s.hasBirthDate
                ? "Dados faciais só para maiores de 18 anos."
                : "Informe a data de nascimento na ficha: dados faciais só para maiores de 18 anos."
              : "Nenhum dado facial guardado. O check-in e a presença continuam possíveis sem biometria."}
          </p>
        )}
        {canEdit && s && (
          <div className="flex flex-wrap gap-2">
            {s.adult && (
              <Button size="sm" variant="outline" onClick={() => setEnrolling(true)}>
                {s.enrolled ? "Refazer rosto" : "Cadastrar rosto"}
              </Button>
            )}
            {s.enrolled && (
              <Button size="sm" variant="outline" className="gap-2 text-destructive" onClick={() => setRemoving(true)}>
                <Trash2 className="h-4 w-4" aria-hidden="true" /> Apagar
              </Button>
            )}
          </div>
        )}
      </CardContent>
      <FaceEnrollDialog open={enrolling} onOpenChange={setEnrolling} memberId={member.id} memberName={member.fullName} hasConsent={hasConsent} />
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Apagar dados faciais?"
        description="O perfil, as amostras e as fotos de referência são apagados agora. O consentimento continua vigente. Não dá para desfazer."
        confirmLabel="Apagar"
        destructive
        onConfirm={() => remove.mutateAsync()}
      />
    </Card>
  );
}
