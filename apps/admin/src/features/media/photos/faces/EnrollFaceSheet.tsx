import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { DateField } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { isConflict } from "../../library/api";
import { photosErrorMessage } from "../api";
import { facesApi } from "./api";
import { PersonLookup } from "./PersonLookup";
import { PhotoCapture } from "./PhotoCapture";
import { faceKeys, type ConsentMethod, type FaceEnrollment, type PersonLookupItem } from "./types";

const METHODS: { value: ConsentMethod; label: string }[] = [
  { value: "IN_PERSON", label: "Presencial" },
  { value: "DOCUMENT", label: "Termo assinado" },
];
const STEPS = ["Pessoa", "Autorização", "Foto"];
type Step = 0 | 1 | 2;

interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function Panel({ open, onOpenChange, title, description, error, footer, children }: SheetProps & {
  title: string;
  description: string;
  error: unknown;
  footer: ReactNode;
  children: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 overflow-y-auto sm:max-w-md">
        <SheetHeader className="pb-4">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-4">
          {error !== null && error !== undefined && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {photosErrorMessage(error)}
            </p>
          )}
          {children}
        </div>
        <SheetFooter className="gap-2 pt-6">{footer}</SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function SaveButton({ saving, disabled, onClick, children }: { saving: boolean; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Button type="button" className="gap-2" disabled={saving || disabled} onClick={onClick}>
      {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {children}
    </Button>
  );
}

/** Pessoa, autorização e foto. O conteúdo desmonta ao fechar: cada abertura começa do zero. */
export function EnrollFaceSheet(props: SheetProps) {
  return props.open ? <EnrollSteps {...props} /> : null;
}

function EnrollSteps({ open, onOpenChange }: SheetProps) {
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>(0);
  const [person, setPerson] = useState<PersonLookupItem | null>(null);
  const [birthDate, setBirthDate] = useState("");
  const [method, setMethod] = useState<ConsentMethod | null>(null);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const term = useQuery({ queryKey: faceKeys.term, queryFn: facesApi.term, enabled: step === 1 });
  /** A autorização e a foto são da pessoa: não passam para a próxima. */
  const choose = (next: PersonLookupItem | null) => {
    if (next?.id === person?.id) return;
    setPerson(next);
    setBirthDate("");
    setMethod(null);
    setPhoto(null);
  };
  const needsBirthDate = person !== null && !person.hasBirthDate;

  const save = useMutation({
    mutationFn: facesApi.enroll,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: faceKeys.enrollments });
      void qc.invalidateQueries({ queryKey: faceKeys.lookup });
      toast.success("Rosto cadastrado.");
      onOpenChange(false);
    },
    onError: (err) => {
      // Já tem cadastro, ou a autorização caiu: a escolha da pessoa não vale mais.
      if (!isConflict(err)) return;
      void qc.invalidateQueries({ queryKey: faceKeys.lookup });
      choose(null);
      setStep(0);
    },
  });
  const submit = () => {
    if (!person || !method || !photo) return;
    save.mutate({ memberId: person.id, method, ...(needsBirthDate ? { birthDate } : {}), file: photo });
  };
  const ready = step === 0 ? person !== null && (!needsBirthDate || birthDate !== "") : method !== null && term.isSuccess;

  return (
    <Panel
      open={open}
      onOpenChange={(next) => !save.isPending && onOpenChange(next)}
      title="Cadastrar rosto"
      description={`Passo ${step + 1} de 3 · ${STEPS[step]}`}
      error={save.error}
      footer={
        <>
          {step > 0 && (
            <Button type="button" variant="outline" disabled={save.isPending} onClick={() => setStep((step - 1) as Step)}>
              Voltar
            </Button>
          )}
          {step < 2 ? (
            <Button type="button" disabled={!ready} onClick={() => setStep((step + 1) as Step)}>
              Continuar
            </Button>
          ) : (
            <SaveButton saving={save.isPending} disabled={!photo} onClick={submit}>
              Cadastrar
            </SaveButton>
          )}
        </>
      }
    >
      {step === 0 && (
        <>
          <div className="rounded-lg border">
            <PersonLookup
              forEnrollment
              value={person?.id}
              onPick={(next) => {
                save.reset();
                choose(next);
              }}
            />
          </div>
          {person && <p className="text-sm font-medium">{person.name}</p>}
          {needsBirthDate && (
            <div className="space-y-1.5">
              <Label htmlFor="face-birth-date">Data de nascimento</Label>
              <DateField id="face-birth-date" value={birthDate} onChange={setBirthDate} />
              <p className="text-xs text-muted-foreground">A ficha não tem a data. A busca é só para maiores de 18.</p>
            </div>
          )}
        </>
      )}
      {step === 1 && (
        <>
          <div className="whitespace-pre-line rounded-md bg-muted p-3 text-sm">
            {term.isError ? photosErrorMessage(term.error) : (term.data?.text ?? "Carregando termo…")}
          </div>
          {term.data && <p className="text-xs text-muted-foreground">Termo v{term.data.version}</p>}
          <RadioGroup value={method ?? ""} onValueChange={(v) => setMethod(v as ConsentMethod)} aria-label="Como a pessoa autorizou">
            {METHODS.map(({ value, label }) => (
              <div key={value} className="flex items-center gap-2">
                <RadioGroupItem value={value} id={`face-method-${value}`} />
                <Label htmlFor={`face-method-${value}`}>{label}</Label>
              </div>
            ))}
          </RadioGroup>
        </>
      )}
      {step === 2 && (
        <PhotoCapture
          value={photo}
          onChange={(next) => {
            save.reset();
            setPhoto(next);
          }}
        />
      )}
    </Panel>
  );
}

export function ReplacePhotoSheet({ enrollment, onClose }: { enrollment: FaceEnrollment; onClose: () => void }) {
  const qc = useQueryClient();
  const [photo, setPhoto] = useState<Blob | null>(null);
  const save = useMutation({
    mutationFn: (file: Blob) => facesApi.replacePhoto(enrollment.id, file),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: faceKeys.enrollments });
      toast.success("Foto trocada.");
      onClose();
    },
  });
  return (
    <Panel
      open
      onOpenChange={(next) => !next && !save.isPending && onClose()}
      title="Trocar a foto"
      description={enrollment.member.name}
      error={save.error}
      footer={
        <SaveButton saving={save.isPending} disabled={!photo} onClick={() => photo && save.mutate(photo)}>
          Trocar
        </SaveButton>
      }
    >
      <PhotoCapture
        value={photo}
        onChange={(next) => {
          save.reset();
          setPhoto(next);
        }}
      />
    </Panel>
  );
}
