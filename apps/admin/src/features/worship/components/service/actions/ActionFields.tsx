import { Link2, Undo2, Volume2, VolumeX, X } from "lucide-react";
import { useId, type KeyboardEvent, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { PonteAction, PonteCatalog, PtzAcao } from "../../../api/worship-api";
import { ACTION_META, UNDOABLE, normalizeEndereco } from "../../../lib/actions";
import { Hint } from "./Hint";

interface Option {
  value: string;
  label: string;
  color?: string | null;
  group?: string;
}

interface FieldsProps {
  action: PonteAction;
  catalog: PonteCatalog | null;
  disabled: boolean;
  onChange: (next: PonteAction) => void;
}

/** Fileira de opções (como um interruptor de várias posições). */
function Segmented<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-none flex-wrap rounded-lg bg-muted p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-60",
            value === o.value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const NONE = "__nenhum__";

/** Escolha de uma opção do catálogo. Valor que não está mais na lista aparece marcado. */
function CatalogSelect({
  label,
  value,
  options,
  placeholder,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: Option[];
  placeholder: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const valid = options.filter((o) => o.value);
  const known = !value || valid.some((o) => o.value === value);
  const groups = [...new Set(valid.map((o) => o.group ?? ""))];
  const item = (o: Option) => (
    <SelectItem key={o.value} value={o.value}>
      <span className="flex items-center gap-2">
        {o.color && <span aria-hidden="true" className="h-3 w-3 flex-none rounded-full border" style={{ background: o.color }} />}
        {o.label}
      </span>
    </SelectItem>
  );
  return (
    <Select value={value || ""} onValueChange={(v) => onChange(v === NONE ? "" : v)} disabled={disabled}>
      <SelectTrigger aria-label={label} className={cn("h-9 min-w-[10rem] flex-auto text-sm", !known && "border-destructive text-destructive")}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {!known && (
          <SelectItem value={value} disabled>
            {value} · não existe mais na igreja
          </SelectItem>
        )}
        {valid.length === 0 && (
          <SelectItem value={NONE} disabled>
            Nada enviado pela Ponte
          </SelectItem>
        )}
        {groups.length > 1
          ? groups.map((g) => (
              <SelectGroup key={g}>
                <SelectLabel className="text-xs text-muted-foreground">{g || "Outras"}</SelectLabel>
                {valid.filter((o) => (o.group ?? "") === g).map(item)}
              </SelectGroup>
            ))
          : valid.map(item)}
      </SelectContent>
    </Select>
  );
}

function ToggleRow({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <label htmlFor={id} className="inline-flex flex-none cursor-pointer items-center gap-2 text-xs text-muted-foreground">
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} className="scale-90" />
      {label}
    </label>
  );
}

/** "Desfaz em N min": só nos tipos que aceitam. Ícone quando vazio. */
function UndoField({ value, disabled, onChange }: { value: number | undefined; disabled: boolean; onChange: (v: number | undefined) => void }) {
  if (value === undefined) {
    return (
      <Hint label="Desfazer sozinho depois de alguns minutos">
        <button
          type="button"
          aria-label="Desfazer sozinho"
          disabled={disabled}
          onClick={() => onChange(5)}
          className="inline-flex h-8 w-8 flex-none items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
        >
          <Undo2 className="h-4 w-4" />
        </button>
      </Hint>
    );
  }
  return (
    <span className="inline-flex flex-none items-center gap-1 text-xs text-muted-foreground">
      <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
      desfaz em
      <input
        aria-label="Desfazer depois de quantos minutos"
                onKeyDown={noSubmit}
        inputMode="numeric"
        value={value ? String(value) : ""}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, "").slice(0, 3)) || 0)}
        className="h-7 w-10 rounded-md border border-input bg-background px-1 text-right tabular-nums text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
      />
      min
      <button
        type="button"
        aria-label="Não desfazer sozinho"
        disabled={disabled}
        onClick={() => onChange(undefined)}
        className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-accent hover:text-foreground"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}

/** Enter num campo do editor não envia o formulário em volta (o do modelo de culto). */
const noSubmit = (e: KeyboardEvent<HTMLInputElement>) => {
  if (e.key === "Enter") e.preventDefault();
};

/** Volume de 0 a 100 com o botão de mudo ao lado (o `som`, que não perde o volume). */
function VolumeField({
  volume,
  muted,
  disabled,
  onVolume,
  onMuted,
}: {
  volume: number;
  muted: boolean;
  disabled: boolean;
  onVolume: (v: number) => void;
  onMuted: (muted: boolean) => void;
}) {
  return (
    <div className="flex min-w-[12rem] flex-auto items-center gap-2">
      <Hint label={muted ? "Sem som: toque para ligar" : "Com som: toque para tirar o som"}>
        <button
          type="button"
          aria-label={muted ? "Ligar o som" : "Tirar o som"}
          aria-pressed={muted}
          disabled={disabled}
          onClick={() => onMuted(!muted)}
          className={cn(
            "inline-flex h-8 w-8 flex-none items-center justify-center rounded-md hover:bg-accent disabled:opacity-50",
            muted ? "text-destructive" : "text-sky-700 dark:text-sky-300",
          )}
        >
          {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
      </Hint>
      <Slider
        aria-label="Volume"
        min={0}
        max={100}
        step={1}
        value={[volume]}
        disabled={disabled}
        onValueChange={([v]) => onVolume(v)}
        className={cn("flex-1", muted && "opacity-40")}
      />
      <span className="w-9 flex-none text-right text-xs tabular-nums text-muted-foreground">{volume}%</span>
    </div>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

/** Sem catálogo, os tipos que dependem dele não têm o que oferecer. */
export function NoCatalog() {
  return <p className="text-xs text-muted-foreground">Abra a Ponte no PC da igreja para trazer as opções.</p>;
}

const items = (list: { id: string; nome: string }[]): Option[] => list.map((i) => ({ value: i.id, label: i.nome }));

const PTZ_OPTIONS: { value: PtzAcao; label: string }[] = [
  { value: "seguir", label: "Segue o pastor" },
  { value: "parar", label: "Para de seguir" },
  { value: "preset", label: "Vai a uma posição" },
  { value: "preset_seguir", label: "Vai à posição e segue" },
];

/** O formulário pequeno de uma ação, com as opções do catálogo. */
export function ActionFields({ action: a, catalog, disabled, onChange }: FieldsProps) {
  const meta = ACTION_META[a.tipo];
  if (meta.needsCatalog && !catalog) return <NoCatalog />;
  const undo = UNDOABLE.includes(a.tipo) ? (
    <UndoField
      value={(a as { desfazer_min?: number }).desfazer_min}
      disabled={disabled}
      onChange={(v) => {
        const next = { ...a } as PonteAction & { desfazer_min?: number };
        if (v === undefined) delete next.desfazer_min;
        else next.desfazer_min = v;
        onChange(next);
      }}
    />
  ) : null;

  switch (a.tipo) {
    case "luz":
      return (
        <CatalogSelect
          label="Cena de luz"
          placeholder="Escolha a cena"
          value={a.cena}
          disabled={disabled}
          options={catalog.luz
            .filter((l) => !/estrob/i.test(l.id))
            .map((l) => ({ value: l.id, label: l.nome, color: l.cor, group: l.grupo === "teatro" ? "Teatro" : "Culto" }))}
          onChange={(cena) => onChange({ tipo: "luz", cena })}
        />
      );

    case "templo": {
      const mode = a.cena !== undefined ? "cena" : a.luzes === "todas_ligadas" ? "acesas" : a.luzes === "todas_desligadas" ? "apagadas" : "luzes";
      const modes = [
        ...(catalog.templo.cenas.length ? [{ value: "cena", label: "Cena" }] : []),
        { value: "acesas", label: "Todas acesas" },
        { value: "apagadas", label: "Todas apagadas" },
        ...(catalog.templo.luzes.length ? [{ value: "luzes", label: "Luz por luz" }] : []),
      ];
      const map = a.luzes && typeof a.luzes === "object" ? a.luzes : {};
      return (
        <div className="flex flex-col gap-2">
          <Segmented
            label="Luzes do templo"
            value={mode}
            options={modes}
            disabled={disabled}
            onChange={(m) =>
              onChange(
                m === "cena"
                  ? { tipo: "templo", cena: "" }
                  : m === "acesas"
                    ? { tipo: "templo", luzes: "todas_ligadas" }
                    : m === "apagadas"
                      ? { tipo: "templo", luzes: "todas_desligadas" }
                      : { tipo: "templo", luzes: {} },
              )
            }
          />
          {mode === "cena" && (
            <CatalogSelect
              label="Cena das luzes do templo"
              placeholder="Escolha a cena"
              value={a.cena ?? ""}
              disabled={disabled}
              options={items(catalog.templo.cenas)}
              onChange={(cena) => onChange({ tipo: "templo", cena })}
            />
          )}
          {mode === "luzes" && (
            <div role="group" aria-label="Luz por luz" className="flex flex-wrap gap-1">
              {[...catalog.templo.luzes, ...Object.keys(map).filter((k) => !catalog.templo.luzes.some((l) => l.id === k)).map((k) => ({ id: k, nome: k }))].map(
                (l) => {
                  const state = map[l.id];
                  const gone = !catalog.templo.luzes.some((x) => x.id === l.id);
                  const next = state === undefined ? true : state === true ? false : undefined;
                  return (
                    <Hint
                      key={l.id}
                      label={`${gone ? "Não existe mais na igreja. " : ""}${state === true ? "Acende" : state === false ? "Apaga" : "Não mexe"} · toque para ${next === true ? "acender" : next === false ? "apagar" : "não mexer"}`}
                    >
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={`${l.nome}: ${state === true ? "acende" : state === false ? "apaga" : "não mexe"}`}
                        onClick={() => {
                          const luzes = { ...map };
                          if (next === undefined) delete luzes[l.id];
                          else luzes[l.id] = next;
                          onChange({ tipo: "templo", luzes });
                        }}
                        className={cn(
                          "rounded-md border px-2 py-1 text-xs font-medium",
                          state === true && "border-amber-400 bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200",
                          state === false && "border-slate-500 bg-slate-800 text-slate-100",
                          state === undefined && "border-dashed text-muted-foreground",
                          gone && "border-destructive text-destructive",
                        )}
                      >
                        {l.nome}
                      </button>
                    </Hint>
                  );
                },
              )}
            </div>
          )}
        </div>
      );
    }

    case "movimento":
      return (
        <CatalogSelect
          label="Movimento"
          placeholder="Escolha o movimento"
          value={a.id === null ? "__parar__" : a.id}
          disabled={disabled}
          options={[{ value: "__parar__", label: "Parar o movimento" }, ...items(catalog.movimentos)]}
          onChange={(id) => onChange({ tipo: "movimento", id: id === "__parar__" ? null : id })}
        />
      );

    case "midia": {
      const byLink = a.link !== undefined;
      const audio = a.de === "audio";
      const files = (catalog?.midias ?? []).filter((m) => m.de === a.de).map((m) => ({ value: m.ref, label: m.nome }));
      return (
        <div className="flex flex-col gap-2">
          <Row>
            {!audio && (
            <Segmented
              label="Vídeo ou imagem"
              value={a.de}
              options={[
                { value: "video", label: "Vídeo" },
                { value: "imagem", label: "Imagem" },
              ]}
              disabled={disabled}
              onChange={(de) => {
                const keepRef = a.ref && catalog?.midias.some((m) => m.ref === a.ref && m.de === de);
                onChange({ ...a, de, ...(byLink ? {} : { ref: keepRef ? a.ref : "" }) });
              }}
            />
            )}
            <Segmented
              label="De onde vem"
              value={byLink ? "link" : "pc"}
              options={[
                { value: "pc", label: "Do PC" },
                { value: "link", label: "Colar um link" },
              ]}
              disabled={disabled}
              onChange={(src) => {
                const { ref: _ref, link: _link, ...rest } = a;
                onChange(src === "link" ? { ...rest, link: "" } : { ...rest, ref: "" });
              }}
            />
          </Row>
          {byLink ? (
            <div className="relative">
              <Link2 aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Link do arquivo"
                onKeyDown={noSubmit}
                placeholder="https://…"
                value={a.link ?? ""}
                maxLength={300}
                disabled={disabled}
                onChange={(e) => onChange({ ...a, link: e.target.value.trim() })}
                className="h-9 pl-8 text-sm"
              />
            </div>
          ) : catalog ? (
            <CatalogSelect
              label={audio ? "Áudio do PC" : a.de === "imagem" ? "Imagem do PC" : "Vídeo do PC"}
              placeholder={audio ? "Escolha o áudio" : a.de === "imagem" ? "Escolha a imagem" : "Escolha o vídeo"}
              value={a.ref ?? ""}
              disabled={disabled}
              options={files}
              onChange={(ref) => onChange({ ...a, ref })}
            />
          ) : (
            <NoCatalog />
          )}
          {a.de !== "imagem" && (
            <Row>
              <VolumeField
                volume={typeof a.volume === "number" ? a.volume : 100}
                muted={a.som === false}
                disabled={disabled}
                onVolume={(volume) => onChange({ ...a, volume })}
                onMuted={(muted) => onChange({ ...a, som: !muted })}
              />
              <ToggleRow label="Repetir" checked={!!a.loop} disabled={disabled} onChange={(loop) => onChange({ ...a, loop })} />
            </Row>
          )}
        </div>
      );
    }

    case "telao":
      return (
        <Row>
          <Segmented
            label="Telão"
            value={a.estado}
            options={[
              { value: "visivel", label: "Mostra" },
              { value: "preto", label: "Tela preta" },
              { value: "fechar", label: "Fecha" },
            ]}
            disabled={disabled}
            onChange={(estado) => onChange({ ...a, estado })}
          />
          {undo}
        </Row>
      );

    case "camera":
      return (
        <Row>
          <CatalogSelect
            label="Cena da câmera"
            placeholder="Escolha a cena do OBS"
            value={a.cena}
            disabled={disabled}
            options={items(catalog.camera)}
            onChange={(cena) => onChange({ ...a, cena })}
          />
          <Segmented
            label="Onde"
            value={a.destino ?? "previa"}
            options={[
              { value: "previa", label: "Prévia" },
              { value: "ar", label: "No ar" },
            ]}
            disabled={disabled}
            onChange={(destino) => onChange({ ...a, destino })}
          />
          {undo}
        </Row>
      );

    case "ptz":
      return (
        <Row>
          <Select
            value={a.acao}
            disabled={disabled}
            onValueChange={(acao: PtzAcao) =>
              onChange(acao.startsWith("preset") ? { tipo: "ptz", acao, preset: a.preset ?? catalog.ptz[0]?.preset } : { tipo: "ptz", acao })
            }
          >
            <SelectTrigger aria-label="O que a câmera do teto faz" className="h-9 min-w-[10rem] flex-auto text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PTZ_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {a.acao.startsWith("preset") && (
            <CatalogSelect
              label="Posição da câmera do teto"
              placeholder="Escolha a posição"
              value={typeof a.preset === "number" ? String(a.preset) : ""}
              disabled={disabled}
              options={catalog.ptz.map((p) => ({ value: String(p.preset), label: `${p.preset} · ${p.nome}` }))}
              onChange={(v) => onChange({ ...a, preset: Number(v) })}
            />
          )}
        </Row>
      );

    case "letras":
      return (
        <div className="flex flex-col gap-2">
          <Row>
            <CatalogSelect
              label="Cena das letras"
              placeholder="Cena do OBS"
              value={a.cena}
              disabled={disabled}
              options={items(catalog.camera)}
              onChange={(cena) => onChange({ ...a, cena })}
            />
            <CatalogSelect
              label="Fonte das letras"
              placeholder="Fonte do OBS"
              value={a.fonte}
              disabled={disabled}
              options={items(catalog.letras)}
              onChange={(fonte) => onChange({ ...a, fonte })}
            />
          </Row>
          <Row>
            <Segmented
              label="Letras"
              value={a.visivel === false ? "esconde" : "mostra"}
              options={[
                { value: "mostra", label: "Mostra" },
                { value: "esconde", label: "Esconde" },
              ]}
              disabled={disabled}
              onChange={(v) => onChange({ ...a, visivel: v === "mostra" })}
            />
            {undo}
          </Row>
        </div>
      );

    case "som":
      return (
        <CatalogSelect
          label="Ação da mesa"
          placeholder="Escolha a ação da mesa"
          value={a.acao}
          disabled={disabled}
          options={items(catalog.som)}
          onChange={(acao) => onChange({ tipo: "som", acao })}
        />
      );

    case "abrir":
      return (
        <div className="flex flex-col gap-2">
          <div className="relative">
            <Link2 aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Link da música"
                onKeyDown={noSubmit}
              placeholder="Link do Spotify ou https://…"
              value={a.endereco}
              maxLength={300}
              disabled={disabled}
              onChange={(e) => onChange({ ...a, endereco: e.target.value })}
              onBlur={() => {
                const endereco = normalizeEndereco(a.endereco);
                if (endereco !== a.endereco) onChange({ ...a, endereco });
              }}
              className="h-9 pl-8 text-sm"
            />
          </div>
          <ToggleRow label="Já começa a tocar" checked={!!a.tocar} disabled={disabled} onChange={(tocar) => onChange({ ...a, tocar })} />
        </div>
      );

    case "cronometro": {
      const toCulto = a.ate === "culto";
      return (
        <Row>
          <Segmented
            label="Contagem até"
            value={toCulto ? "culto" : "hora"}
            options={[
              { value: "culto", label: "Até o culto" },
              { value: "hora", label: "Até uma hora" },
            ]}
            disabled={disabled}
            onChange={(v) => onChange({ tipo: "cronometro", ate: v === "culto" ? "culto" : "" })}
          />
          {!toCulto && (
            <Input
              type="time"
              aria-label="Hora da contagem"
                onKeyDown={noSubmit}
              value={a.ate}
              disabled={disabled}
              onChange={(e) => onChange({ tipo: "cronometro", ate: e.target.value })}
              className="h-9 w-28 text-sm"
            />
          )}
        </Row>
      );
    }

    case "agenda":
      return (
        <Row>
          <Segmented
            label="Agenda"
            value={a.estado ?? "abrir"}
            options={[
              { value: "abrir", label: "Abre" },
              { value: "fechar", label: "Fecha" },
            ]}
            disabled={disabled}
            onChange={(estado) => onChange({ ...a, estado })}
          />
          {undo}
        </Row>
      );

    case "pix":
      return (
        <Row>
          <Segmented
            label="Pix"
            value={a.ligar === false ? "tira" : "mostra"}
            options={[
              { value: "mostra", label: "Mostra" },
              { value: "tira", label: "Tira" },
            ]}
            disabled={disabled}
            onChange={(v) => onChange({ ...a, ligar: v === "mostra" })}
          />
          {undo}
        </Row>
      );
  }
}
