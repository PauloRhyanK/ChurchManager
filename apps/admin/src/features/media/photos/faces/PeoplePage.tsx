import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, Images, ScanSearch, ShieldOff, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import {
  DataTable,
  EmptyState,
  FilterBar,
  FormRow,
  IconButton,
  PageShell,
  PersonAvatar,
  SideSheetForm,
  StatusBadge,
  statusProps,
  usePagedQuery,
  type DataTableColumn,
} from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { useMediaAccess } from "../../access";
import { photosErrorMessage } from "../api";
import { EnrollmentReviewQueue } from "../offer/EnrollmentReviewQueue";
import { PhotosTabs } from "../PhotosTabs";
import { facesApi } from "./api";
import { EnrollFaceSheet, ReplacePhotoSheet } from "./EnrollFaceSheet";
import { ENROLLMENT_SOURCE_LABEL, ENROLLMENT_STATUS, faceKeys, type EnrollmentSource, type EnrollmentStatus, type FaceEnrollment } from "./types";

const STATUS_OPTIONS = (Object.keys(ENROLLMENT_STATUS) as EnrollmentStatus[]).map((value) => ({ value, label: ENROLLMENT_STATUS[value].label }));
const SOURCE_OPTIONS = (Object.keys(ENROLLMENT_SOURCE_LABEL) as EnrollmentSource[]).map((value) => ({
  value,
  label: ENROLLMENT_SOURCE_LABEL[value],
}));

const revokeSchema = z.object({ reason: z.string().trim().min(1, "Informe o motivo.").max(255, "Use até 255 caracteres.") });
type RevokeValues = z.infer<typeof revokeSchema>;

/** `/midia/fotos/pessoas`: quem ativou "Encontrar minhas fotos". */
export default function PeoplePage() {
  const { isPhotos, isAdmin } = useMediaAccess();
  const engine = useQuery({ queryKey: faceKeys.engine, queryFn: facesApi.engine });
  const [enrolling, setEnrolling] = useState(false);
  const canEnroll = (isPhotos || isAdmin) && engine.data?.enabled === true;

  return (
    <PageShell
      title="Fotos do culto"
      icon={Images}
      actions={
        canEnroll ? (
          <Button className="gap-2" onClick={() => setEnrolling(true)}>
            <UserPlus className="h-4 w-4" aria-hidden="true" /> Cadastrar rosto
          </Button>
        ) : undefined
      }
    >
      <PhotosTabs />
      {engine.isPending ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : engine.isError ? (
        <EmptyState
          title={photosErrorMessage(engine.error)}
          action={
            <Button variant="outline" onClick={() => void engine.refetch()}>
              Tentar de novo
            </Button>
          }
        />
      ) : engine.data.enabled ? (
        <>
          {(isPhotos || isAdmin) && <EnrollmentReviewQueue />}
          <EnrollmentsTable canWrite={isPhotos || isAdmin} canRevoke={isAdmin} />
        </>
      ) : (
        <EmptyState icon={ScanSearch} title="Reconhecimento desligado neste ambiente" />
      )}
      <EnrollFaceSheet open={enrolling} onOpenChange={setEnrolling} />
    </PageShell>
  );
}

function EnrollmentsTable({ canWrite, canRevoke }: { canWrite: boolean; canRevoke: boolean }) {
  const qc = useQueryClient();
  const [replacing, setReplacing] = useState<FaceEnrollment | null>(null);
  const [revoking, setRevoking] = useState<FaceEnrollment | null>(null);
  const list = usePagedQuery({
    queryKey: faceKeys.enrollments,
    queryFn: facesApi.enrollments,
    filters: ["status", "source"] as const,
  });

  const columns: DataTableColumn<FaceEnrollment>[] = [
    {
      id: "member",
      header: "Pessoa",
      primary: true,
      cell: ({ member, referenceUrl }) => (
        <span className="flex items-center gap-3">
          <PersonAvatar name={member.name} photoUrl={referenceUrl ?? member.photoUrl} />
          <span className="font-medium">{member.name}</span>
        </span>
      ),
    },
    { id: "source", header: "Origem", cell: ({ source }) => ENROLLMENT_SOURCE_LABEL[source] },
    { id: "createdAt", header: "Desde", cell: ({ createdAt }) => formatDate(createdAt) },
    { id: "status", header: "Situação", cell: ({ status }) => <StatusBadge {...statusProps(ENROLLMENT_STATUS, status)} /> },
  ];
  if (canWrite || canRevoke) {
    columns.push({
      id: "actions",
      header: <span className="sr-only">Ações</span>,
      align: "right",
      cell: (row) => (
        <span className="inline-flex gap-1">
          {canWrite && <IconButton icon={Camera} label="Trocar a foto" onClick={() => setReplacing(row)} />}
          {canRevoke && (
            <IconButton icon={ShieldOff} label="Revogar" className="text-destructive hover:text-destructive" onClick={() => setRevoking(row)} />
          )}
        </span>
      ),
    });
  }

  return (
    <>
      <FilterBar
        search={{ value: list.search, onChange: list.setSearch, placeholder: "Buscar pessoa…" }}
        selects={[
          {
            key: "status",
            label: "Situação",
            value: list.filters.status,
            onChange: (value) => list.setFilter("status", value),
            allLabel: "Todas as situações",
            options: STATUS_OPTIONS,
          },
          {
            key: "source",
            label: "Origem",
            value: list.filters.source,
            onChange: (value) => list.setFilter("source", value),
            allLabel: "Todas as origens",
            options: SOURCE_OPTIONS,
          },
        ]}
        onClear={list.reset}
        hasActiveFilters={list.hasActiveFilters}
      />
      <DataTable
        {...list.tableProps}
        columns={columns}
        rowKey={(row) => row.id}
        empty={{ icon: ScanSearch, title: list.hasActiveFilters ? "Ninguém com esses filtros" : "Ninguém cadastrado ainda" }}
      />
      {replacing && <ReplacePhotoSheet enrollment={replacing} onClose={() => setReplacing(null)} />}
      <SideSheetForm<RevokeValues, RevokeValues>
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={revoking ? `Revogar: ${revoking.member.name}` : "Revogar"}
        schema={revokeSchema}
        defaultValues={{ reason: "" }}
        submitLabel="Revogar"
        onSubmit={async ({ reason }) => {
          if (revoking) await facesApi.revoke(revoking.id, reason);
        }}
        onSuccess={() => {
          void qc.invalidateQueries({ queryKey: faceKeys.enrollments });
          void qc.invalidateQueries({ queryKey: faceKeys.lookup });
          toast.success("Autorização revogada.");
        }}
      >
        {(form) => (
          <>
            <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
              A foto do rosto, o cadastro e as fotos encontradas pelo reconhecimento serão apagados. As marcações feitas à mão ficam. Não tem
              volta.
            </p>
            <FormRow control={form.control} name="reason" label="Motivo">
              {(field) => <Input maxLength={255} {...field} />}
            </FormRow>
          </>
        )}
      </SideSheetForm>
    </>
  );
}
