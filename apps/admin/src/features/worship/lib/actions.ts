import type { MediaKind, PonteAction, PonteActionType, PonteCatalog } from "../api/worship-api";

/**
 * Regras das ações de um momento (docs/api/ponte-acoes.md, seção 1): as mesmas
 * da tela `/etapas` da Ponte, para avisar antes de salvar.
 */

/** Teto da API e da Ponte. */
export const MAX_ACTIONS = 12;
/** Mídias que começam juntas num momento: uma no telão (vídeo ou imagem) e até três áudios. */
export const MAX_SCREEN_MEDIA = 1;
export const MAX_AUDIOS = 3;

/** Cor da etiqueta: âmbar para luz, azul para vídeo e telão, neutro para o resto. */
export type ActionTone = "amber" | "blue" | "neutral";

export interface ActionTypeMeta {
  label: string;
  /** Dica do botão do tipo. */
  hint: string;
  tone: ActionTone;
  /** Sem catálogo da Ponte não dá para escolher as opções. */
  needsCatalog: boolean;
}

/** Ordem da fileira de tipos no editor. */
export const ACTION_TYPES: PonteActionType[] = [
  "luz",
  "templo",
  "movimento",
  "midia",
  "telao",
  "camera",
  "ptz",
  "letras",
  "som",
  "abrir",
  "cronometro",
  "agenda",
  "pix",
];

export const ACTION_META: Record<PonteActionType, ActionTypeMeta> = {
  luz: { label: "Luz do palco", hint: "Uma cena de luz salva na Ponte", tone: "amber", needsCatalog: true },
  templo: { label: "Luzes do templo", hint: "Uma cena das luzes do templo, ou luz por luz", tone: "amber", needsCatalog: true },
  movimento: { label: "Movimento", hint: "Movimento das luzes que se mexem", tone: "neutral", needsCatalog: true },
  midia: { label: "Vídeo ou imagem no telão", hint: "Vídeo ou imagem no telão: do PC da igreja ou por link", tone: "blue", needsCatalog: false },
  telao: { label: "Telão", hint: "Mostra, tela preta ou fecha", tone: "blue", needsCatalog: false },
  camera: { label: "Câmera", hint: "Cena do OBS na prévia ou no ar", tone: "neutral", needsCatalog: true },
  ptz: { label: "Câmera do teto", hint: "Seguir o pastor, parar ou ir a uma posição salva", tone: "neutral", needsCatalog: true },
  letras: { label: "Letras", hint: "Letras na transmissão (fonte do OBS)", tone: "neutral", needsCatalog: true },
  som: { label: "Mesa de som", hint: "Uma ação liberada da mesa", tone: "neutral", needsCatalog: true },
  abrir: { label: "Música no PC", hint: "Playlist do Spotify ou página, por link", tone: "neutral", needsCatalog: false },
  cronometro: { label: "Contagem", hint: "Contagem até a hora do culto ou até uma hora", tone: "neutral", needsCatalog: false },
  agenda: { label: "Agenda", hint: "Abre ou fecha a agenda no projetor", tone: "neutral", needsCatalog: false },
  pix: { label: "Pix", hint: "Mostra ou tira o Pix do telão", tone: "neutral", needsCatalog: false },
};

/** Áudio é uma `midia`, mas tem botão e nome próprios. */
export const AUDIO_META: ActionTypeMeta = {
  label: "Áudio",
  hint: "Áudio que começa junto com o momento, com o seu volume",
  tone: "blue",
  needsCatalog: false,
};

/** Nome da ação na tela (áudio tem o seu). */
export const actionMeta = (a: PonteAction): ActionTypeMeta | undefined =>
  a.tipo === "midia" && a.de === "audio" ? AUDIO_META : ACTION_META[a.tipo];

const isScreenMedia = (a: PonteAction) => a.tipo === "midia" && a.de !== "audio";
const isAudio = (a: PonteAction) => a.tipo === "midia" && a.de === "audio";

/** Quantas mídias de telão e de áudio a lista já tem (para travar os botões). */
export function mediaCount(actions: PonteAction[]): { screen: number; audio: number } {
  return { screen: actions.filter(isScreenMedia).length, audio: actions.filter(isAudio).length };
}

/** Uma mídia nova: vídeo (ou imagem) no telão, ou áudio. */
export function newMedia(de: MediaKind): PonteAction {
  return { tipo: "midia", de, ref: "", loop: false, som: true, volume: 100 };
}

/** Tipos que aceitam `desfazer_min`. */
export const UNDOABLE: PonteActionType[] = ["pix", "camera", "agenda", "telao", "letras"];

const PTZ_ACOES = ["seguir", "parar", "preset", "preset_seguir"] as const;
const TELAO_ESTADOS = ["visivel", "preto", "fechar"] as const;
const ENDERECO_RE = /^(spotify:[A-Za-z0-9:]{1,120}|https:\/\/[^\s"'<>]{1,300})$/;
const SPOTIFY_WEB_RE = /^https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(playlist|album|track|artist)\/([A-Za-z0-9]+)/;
const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const TEMPLO_CENA_RE = /^[a-z0-9_-]{1,24}$/;
const TEMPLO_LUZ_RE = /^[A-Za-z0-9_-]{1,20}$/;
const SOM_RE = /^[a-z0-9]{1,32}$/;
const MOVIMENTO_RE = /^[\w-]{1,60}$/;
const LINK_RE = /^https:\/\/[^\s"'<>]{1,292}$/;

const has = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length >= 1 && v.length <= max;
const isInt = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** Link da web do Spotify vira `spotify:tipo:ID`, como a API guarda. */
export function normalizeEndereco(raw: string): string {
  const value = raw.trim();
  const web = SPOTIFY_WEB_RE.exec(value);
  return web ? `spotify:${web[1]}:${web[2]}` : value;
}

/** A ação nova de cada tipo, para preencher. */
export function newAction(tipo: PonteActionType, catalog: PonteCatalog | null): PonteAction {
  switch (tipo) {
    case "luz":
      return { tipo, cena: "" };
    case "templo":
      return catalog?.templo.cenas.length ? { tipo, cena: "" } : { tipo, luzes: "todas_ligadas" };
    case "camera":
      return { tipo, cena: "", destino: "previa" };
    case "ptz":
      return { tipo, acao: "seguir" };
    case "telao":
      return { tipo, estado: "visivel" };
    case "letras":
      return { tipo, cena: "", fonte: catalog?.letras.length === 1 ? catalog.letras[0].id : "", visivel: true };
    case "cronometro":
      return { tipo, ate: "culto" };
    case "agenda":
      return { tipo, estado: "abrir" };
    case "abrir":
      return { tipo, endereco: "", tocar: false };
    case "som":
      return { tipo, acao: "" };
    case "pix":
      return { tipo, ligar: true };
    case "midia":
      return newMedia("video");
    case "movimento":
      return { tipo, id: "" };
  }
}

/** Mensagem do que falta numa ação, em pt-BR; null quando está valendo. */
export function actionError(a: PonteAction): string | null {
  if ("desfazer_min" in a && a.desfazer_min !== undefined && !isInt(a.desfazer_min, 1, 120)) {
    return "Desfazer: de 1 a 120 minutos.";
  }
  switch (a.tipo) {
    case "luz":
      if (!isText(a.cena, 60)) return "Escolha a cena de luz.";
      if (/estrob/i.test(a.cena)) return "Estrobo não é ação de momento: fica no botão da Ponte.";
      return null;
    case "templo": {
      const hasCena = has(a, "cena") && a.cena !== undefined;
      const hasLuzes = has(a, "luzes") && a.luzes !== undefined;
      if (hasCena === hasLuzes) return "Escolha uma cena ou as luzes do templo.";
      if (hasCena) return TEMPLO_CENA_RE.test(a.cena ?? "") ? null : "Escolha a cena do templo.";
      if (a.luzes === "todas_ligadas" || a.luzes === "todas_desligadas") return null;
      const map = a.luzes && typeof a.luzes === "object" ? a.luzes : {};
      const keys = Object.keys(map);
      if (!keys.length) return "Escolha ao menos uma luz do templo.";
      if (keys.length > 16) return "No máximo 16 luzes do templo por ação.";
      if (keys.some((k) => !TEMPLO_LUZ_RE.test(k) || typeof map[k] !== "boolean")) return "Luz do templo inválida.";
      return null;
    }
    case "camera":
      if (!isText(a.cena, 80)) return "Escolha a cena da câmera.";
      if (a.destino !== undefined && a.destino !== "previa" && a.destino !== "ar") return "Escolha prévia ou no ar.";
      return null;
    case "ptz":
      if (!PTZ_ACOES.includes(a.acao)) return "Escolha o que a câmera do teto faz.";
      if (a.acao.startsWith("preset")) return isInt(a.preset, 1, 128) ? null : "Escolha a posição da câmera do teto.";
      return null;
    case "telao":
      return TELAO_ESTADOS.includes(a.estado) ? null : "Escolha o que o telão faz.";
    case "letras":
      if (!isText(a.cena, 80) || !isText(a.fonte, 80)) return "Escolha a cena e a fonte das letras.";
      return null;
    case "cronometro":
      return a.ate === "culto" || HORA_RE.test(a.ate) ? null : "Escolha a hora da contagem.";
    case "agenda":
      return a.estado === undefined || a.estado === "abrir" || a.estado === "fechar" ? null : "Escolha abrir ou fechar.";
    case "abrir":
      return ENDERECO_RE.test(normalizeEndereco(a.endereco)) ? null : "Cole um link do Spotify ou um endereço https://";
    case "som":
      return SOM_RE.test(a.acao) ? null : "Escolha a ação da mesa.";
    case "pix":
      return null;
    case "midia": {
      if (a.de !== "video" && a.de !== "imagem" && a.de !== "audio") return "Escolha vídeo, imagem ou áudio.";
      if (a.volume !== undefined && !isInt(a.volume, 0, 100)) return "Volume: de 0 a 100.";
      const hasRef = typeof a.ref === "string" && a.ref.length > 0;
      const hasLink = typeof a.link === "string" && a.link.length > 0;
      if (hasRef === hasLink) {
        return a.de === "video" ? "Escolha o vídeo ou cole um link." : a.de === "audio" ? "Escolha o áudio ou cole um link." : "Escolha a imagem ou cole um link.";
      }
      if (hasRef) return isText(a.ref, 200) ? null : "Arquivo inválido.";
      return LINK_RE.test(a.link ?? "") ? null : "O link precisa começar com https:// (até 300 caracteres).";
    }
    case "movimento":
      return a.id === null || MOVIMENTO_RE.test(a.id) ? null : "Escolha o movimento.";
  }
}

/** Primeiro erro de uma lista de ações, com a posição; null quando está tudo valendo. */
export function actionsError(actions: PonteAction[] | null): string | null {
  if (!actions) return null;
  if (actions.length > MAX_ACTIONS) return `No máximo ${MAX_ACTIONS} ações por momento.`;
  const media = mediaCount(actions);
  if (media.screen > MAX_SCREEN_MEDIA) return "Só um vídeo ou imagem no telão por momento.";
  if (media.audio > MAX_AUDIOS) return `No máximo ${MAX_AUDIOS} áudios por momento.`;
  for (let i = 0; i < actions.length; i += 1) {
    const error = actionError(actions[i]);
    if (error) return `${actionMeta(actions[i])?.label ?? "Ação"}: ${error}`;
  }
  return null;
}

const withUndo = <T extends object>(item: T, a: { desfazer_min?: number }): T =>
  typeof a.desfazer_min === "number" ? { ...item, desfazer_min: a.desfazer_min } : item;

/**
 * A ação montada campo a campo, só com os campos do tipo (regra do AGENTS.md):
 * nada que veio a mais na leitura ou no catálogo volta no corpo.
 */
export function actionBody(a: PonteAction): PonteAction {
  switch (a.tipo) {
    case "luz":
      return { tipo: "luz", cena: a.cena };
    case "templo":
      return a.cena !== undefined ? { tipo: "templo", cena: a.cena } : { tipo: "templo", luzes: a.luzes ?? "todas_ligadas" };
    case "camera":
      return withUndo({ tipo: "camera", cena: a.cena, destino: a.destino ?? "previa" }, a);
    case "ptz":
      return a.acao.startsWith("preset") ? { tipo: "ptz", acao: a.acao, preset: a.preset } : { tipo: "ptz", acao: a.acao };
    case "telao":
      return withUndo({ tipo: "telao", estado: a.estado }, a);
    case "letras":
      return withUndo({ tipo: "letras", cena: a.cena, fonte: a.fonte, visivel: a.visivel ?? true }, a);
    case "cronometro":
      return { tipo: "cronometro", ate: a.ate };
    case "agenda":
      return withUndo({ tipo: "agenda", estado: a.estado ?? "abrir" }, a);
    case "abrir":
      return { tipo: "abrir", endereco: normalizeEndereco(a.endereco), tocar: a.tocar ?? false };
    case "som":
      return { tipo: "som", acao: a.acao };
    case "pix":
      return withUndo({ tipo: "pix", ligar: a.ligar ?? true }, a);
    case "midia": {
      const base = { tipo: "midia" as const, de: a.de, loop: a.loop ?? false, som: a.som ?? true, volume: a.volume ?? 100 };
      return a.link ? { ...base, link: a.link } : { ...base, ref: a.ref ?? "" };
    }
    case "movimento":
      return { tipo: "movimento", id: a.id };
  }
}

/** Ações do catálogo (momentos padrão da Ponte) limpas e dentro do teto. Tipos desconhecidos ficam fora. */
export function sanitizeActions(actions: PonteAction[]): PonteAction[] {
  return actions
    .filter((a) => a && typeof a === "object" && (ACTION_TYPES as string[]).includes(a.tipo))
    .slice(0, MAX_ACTIONS)
    .map(actionBody);
}

const nameIn = (items: { id: string; nome: string }[], id: string) => items.find((i) => i.id === id)?.nome;

const TELAO_TEXT: Record<string, string> = { visivel: "Mostra o telão", preto: "Tela preta", fechar: "Fecha o telão" };
const PTZ_TEXT: Record<string, string> = { seguir: "Segue o pastor", parar: "Para de seguir" };

/** Texto curto de uma ação (etiqueta e dica), com os nomes do catálogo quando houver. */
export function actionSummary(a: PonteAction, catalog: PonteCatalog | null): string {
  switch (a.tipo) {
    case "luz":
      return a.cena ? (catalog ? nameIn(catalog.luz, a.cena) : undefined) ?? a.cena : "Luz a escolher";
    case "templo":
      if (a.cena !== undefined) return a.cena ? (catalog ? nameIn(catalog.templo.cenas, a.cena) : undefined) ?? a.cena : "Templo a escolher";
      if (a.luzes === "todas_ligadas") return "Templo aceso";
      if (a.luzes === "todas_desligadas") return "Templo apagado";
      return `${Object.keys(a.luzes ?? {}).length} luzes do templo`;
    case "camera":
      return a.cena ? `${a.cena}${a.destino === "ar" ? " no ar" : ""}` : "Câmera a escolher";
    case "ptz": {
      if (!a.acao.startsWith("preset")) return PTZ_TEXT[a.acao] ?? "Câmera do teto";
      const pos = catalog?.ptz.find((p) => p.preset === a.preset)?.nome ?? (a.preset ? `posição ${a.preset}` : "posição");
      return a.acao === "preset_seguir" ? `${pos} e segue` : pos;
    }
    case "telao":
      return TELAO_TEXT[a.estado] ?? "Telão";
    case "letras":
      return a.visivel === false ? "Esconde as letras" : "Letras";
    case "cronometro":
      return a.ate === "culto" ? "Contagem até o culto" : `Contagem até ${a.ate}`;
    case "agenda":
      return a.estado === "fechar" ? "Fecha a agenda" : "Agenda";
    case "abrir": {
      const e = normalizeEndereco(a.endereco);
      if (!e) return "Link a colar";
      return e.startsWith("spotify:") ? "Spotify" : e.replace(/^https:\/\//, "").split("/")[0];
    }
    case "som":
      return a.acao ? (catalog ? nameIn(catalog.som, a.acao) : undefined) ?? a.acao : "Mesa a escolher";
    case "pix":
      return a.ligar === false ? "Tira o Pix" : "Pix";
    case "midia": {
      const what = a.de === "imagem" ? "Imagem" : a.de === "audio" ? "Áudio" : "Vídeo";
      if (a.link) return `${what} por link`;
      if (!a.ref) return `${what} a escolher`;
      const name = catalog?.midias.find((m) => m.ref === a.ref)?.nome ?? a.ref;
      return a.de !== "imagem" && a.som !== false && typeof a.volume === "number" && a.volume < 100 ? `${name} · ${a.volume}%` : name;
    }
    case "movimento":
      if (a.id === null) return "Para o movimento";
      return a.id ? (catalog ? nameIn(catalog.movimentos, a.id) : undefined) ?? a.id : "Movimento a escolher";
  }
}

/**
 * O que a ação aponta e não está mais no catálogo da igreja ("não existe mais
 * na igreja"); null quando está tudo lá, ou sem catálogo para comparar.
 */
export function missingInCatalog(a: PonteAction, catalog: PonteCatalog | null): string | null {
  if (!catalog) return null;
  const ids = (items: { id: string }[]) => new Set(items.map((i) => i.id));
  switch (a.tipo) {
    case "luz":
      return a.cena && !ids(catalog.luz).has(a.cena) ? a.cena : null;
    case "templo": {
      if (a.cena) return ids(catalog.templo.cenas).has(a.cena) ? null : a.cena;
      if (a.luzes && typeof a.luzes === "object") {
        const known = ids(catalog.templo.luzes);
        const gone = Object.keys(a.luzes).filter((k) => !known.has(k));
        return gone.length ? gone.join(", ") : null;
      }
      return null;
    }
    case "camera":
      return a.cena && !ids(catalog.camera).has(a.cena) ? a.cena : null;
    case "letras": {
      const gone = [
        a.cena && !ids(catalog.camera).has(a.cena) ? a.cena : null,
        a.fonte && !ids(catalog.letras).has(a.fonte) ? a.fonte : null,
      ].filter(Boolean);
      return gone.length ? gone.join(", ") : null;
    }
    case "ptz":
      return a.acao.startsWith("preset") && typeof a.preset === "number" && !catalog.ptz.some((p) => p.preset === a.preset)
        ? `posição ${a.preset}`
        : null;
    case "som":
      return a.acao && !ids(catalog.som).has(a.acao) ? a.acao : null;
    case "midia":
      return a.ref && !catalog.midias.some((m) => m.ref === a.ref) ? a.ref : null;
    case "movimento":
      return a.id && !ids(catalog.movimentos).has(a.id) ? a.id : null;
    default:
      return null;
  }
}

/** Comparação que não depende da ordem das chaves (o servidor pode devolver em outra ordem). */
export function sameActions(a: PonteAction[] | null | undefined, b: PonteAction[] | null | undefined): boolean {
  const stable = (v: unknown) =>
    JSON.stringify(v ?? null, (_k, x) =>
      x && typeof x === "object" && !Array.isArray(x)
        ? Object.keys(x)
            .sort()
            .reduce<Record<string, unknown>>((o, k) => {
              o[k] = (x as Record<string, unknown>)[k];
              return o;
            }, {})
        : x,
    );
  return stable(a?.map(actionBody) ?? null) === stable(b?.map(actionBody) ?? null);
}

/** "Apresentação": já abre com vídeo, luz do palco e luzes do templo para preencher. */
export function presentationActions(catalog: PonteCatalog | null): PonteAction[] {
  return [newAction("midia", catalog), newAction("luz", catalog), newAction("templo", catalog)];
}
