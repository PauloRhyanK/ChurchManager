import { AnnotatedFile, type AnnotationMark, type ViewableFile } from "./AnnotatedFile";
import { pairFiles } from "./approval-helpers";

type Side = { number: number; files: (ViewableFile & { annotations: AnnotationMark[] })[] };

const noop = async () => undefined;

/** Cada arquivo ao lado do seu par na versão anterior, só para ver. */
export function CompareView({ current, previous }: { current: Side; previous: Side }) {
  return (
    <div className="space-y-6">
      {pairFiles(current.files, previous.files).map(({ current: file, previous: before }) => (
        <section key={file.id} aria-label={file.label ?? "Arquivo"} className="space-y-2">
          {file.label && <h3 className="text-sm font-semibold">{file.label}</h3>}
          <div className="grid grid-cols-2 items-start gap-3">
            <figure className="min-w-0 space-y-1.5">
              <figcaption className="text-xs text-muted-foreground">Versão {previous.number}</figcaption>
              {before ? (
                <AnnotatedFile file={before} annotations={before.annotations} canAnnotate={false} onAdd={noop} />
              ) : (
                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">Não havia este arquivo.</p>
              )}
            </figure>
            <figure className="min-w-0 space-y-1.5">
              <figcaption className="text-xs text-muted-foreground">Versão {current.number}</figcaption>
              <AnnotatedFile file={file} annotations={[]} canAnnotate={false} onAdd={noop} />
            </figure>
          </div>
        </section>
      ))}
    </div>
  );
}
