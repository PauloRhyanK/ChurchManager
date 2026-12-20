// Culto montado: as ações de um momento (o que a Ponte faz quando o operador toca nele).
// Contrato em docs/api/ponte-acoes.md, seção 1. O formato é o da tela /etapas da Ponte
// (apps/ponte/pc/ponte/ajustes.py, `_acoes_dos_momentos`), com as chaves em português.
//
// Módulo puro (sem Nest nem Prisma) e única fonte das regras: DTOs e serviços chamam daqui.
import { createHash } from 'node:crypto';

export const MAX_ACTIONS = 12;
/** Várias mídias ao mesmo tempo: por momento, uma de telão (vídeo ou imagem) e até três áudios. */
export const MAX_SCREEN_MEDIA = 1;
export const MAX_AUDIO_MEDIA = 3;

/** O que passa do limite de mídias da lista (já normalizada), ou `null`. */
export function mediaLimitProblem(actions: PonteAction[]): string | null {
  const midias = actions.filter((a) => a.tipo === 'midia');
  if (midias.filter((a) => a.de !== 'audio').length > MAX_SCREEN_MEDIA) return 'no máximo uma mídia de telão (vídeo ou imagem) por momento';
  if (midias.filter((a) => a.de === 'audio').length > MAX_AUDIO_MEDIA) return `no máximo ${MAX_AUDIO_MEDIA} áudios por momento`;
  return null;
}

/** Uma ação já reconstruída campo a campo: `tipo` e os campos daquele tipo. */
export type PonteAction = { tipo: string } & Record<string, unknown>;

/** Erro de formato, com a mensagem em pt-BR pronta para a resposta 400. */
export class ActionsError extends Error {}

type Raw = Record<string, unknown>;

export function fail(message: string): never {
  throw new ActionsError(message);
}

export const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);

/** O caractere nulo e a metade solta de um par: o JSONB do Postgres não guarda (seria 500). */
const UNSTORABLE = /\u0000|\p{Cs}/u;

/** Texto de `min` a `max` caracteres, guardado como veio. Com `min` 1, só espaços não vale. */
export function text(value: unknown, max: number, what: string, min = 1): string {
  if (typeof value !== 'string' || value.length > max || UNSTORABLE.test(value) || (min > 0 && !value.trim())) {
    fail(`${what}: texto de ${min} a ${max} caracteres`);
  }
  return value as string;
}

export function oneOf<T extends string>(value: unknown, options: readonly T[], what: string, fallback?: T): T {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== 'string' || !options.includes(value as T)) fail(`${what}: use ${options.join(', ')}`);
  return value as T;
}

export function integer(value: unknown, min: number, max: number, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    fail(`${what}: número inteiro de ${min} a ${max}`);
  }
  return value as number;
}

function bool(value: unknown, fallback: boolean, what: string): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') fail(`${what}: verdadeiro ou falso`);
  return value as boolean;
}

/** Recusa chave fora da lista: nada entra sem ser reconstruído. */
export function onlyKeys(raw: Raw, allowed: readonly string[], where: string): void {
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) fail(`${where}: campo desconhecido "${key.slice(0, 40)}"`);
  }
}

const TEMPLO_CENA = /^[a-z0-9_-]{1,24}$/;
const TEMPLO_LUZ = /^[A-Za-z0-9_-]{1,20}$/;
const TEMPLO_TODAS = ['todas_ligadas', 'todas_desligadas'] as const;
const PTZ_ACOES = ['seguir', 'parar', 'preset', 'preset_seguir'] as const;
// Aceita também "8:30", como a tela da Ponte.
const HORA = /^([01]?\d|2[0-3]):[0-5]\d$/;
const ABRIR = /^(spotify:[A-Za-z0-9:]{1,120}|https:\/\/[^\s"'<>]{1,300})$/;
const SPOTIFY_LINK = /^https:\/\/open\.spotify\.com\/(playlist|album|track|artist)\/([A-Za-z0-9]+)/;
const SOM_ACAO = /^[a-z0-9]{1,32}$/;
const LINK = /^https:\/\/[^\s"'<>]+$/;
// O `\w` do contrato como o Python da Ponte lê: letras (com acento), números e "_".
const MOVIMENTO = /^[\p{L}\p{N}_-]{1,60}$/u;

function temploLuzes(value: unknown): string | Record<string, boolean> {
  if (typeof value === 'string' && (TEMPLO_TODAS as readonly string[]).includes(value)) return value;
  if (!isObject(value)) fail('templo: luzes é "todas_ligadas", "todas_desligadas" ou um mapa de luzes');
  const ids = Object.keys(value as Raw).sort();
  if (ids.length < 1 || ids.length > 16) fail('templo: de 1 a 16 luzes');
  const out: Record<string, boolean> = {};
  for (const id of ids) {
    const on = (value as Raw)[id];
    if (!TEMPLO_LUZ.test(id) || typeof on !== 'boolean') fail('templo: cada luz é ligada (true) ou desligada (false)');
    out[id] = on as boolean;
  }
  return out;
}

interface Rule {
  campos: readonly string[];
  /** Aceita `desfazer_min` (a ação se desfaz sozinha depois desses minutos). */
  desfaz?: true;
  montar: (a: Raw) => Raw;
}

// A ordem dos campos de cada `montar` é a ordem em que a ação é guardada e devolvida.
const RULES = new Map<string, Rule>([
  ['luz', {
    campos: ['cena'],
    montar: (a) => {
      const cena = text(a.cena, 60, 'luz: cena').trim();
      if (/estrob/i.test(cena)) fail('luz: estrobo não é ação (é botão próprio da Ponte)');
      return { cena };
    },
  }],
  ['templo', {
    campos: ['cena', 'luzes'],
    montar: (a) => {
      if ((a.cena !== undefined) === (a.luzes !== undefined)) fail('templo: informe a cena ou as luzes (só um dos dois)');
      if (a.luzes !== undefined) return { luzes: temploLuzes(a.luzes) };
      if (typeof a.cena !== 'string' || !TEMPLO_CENA.test(a.cena)) fail('templo: cena inválida');
      return { cena: a.cena };
    },
  }],
  ['camera', {
    campos: ['cena', 'destino'],
    desfaz: true,
    montar: (a) => ({
      cena: text(a.cena, 80, 'camera: cena'),
      destino: oneOf(a.destino, ['previa', 'ar'], 'camera: destino', 'previa'),
    }),
  }],
  ['ptz', {
    campos: ['acao', 'preset'],
    montar: (a) => {
      const acao = oneOf(a.acao, PTZ_ACOES, 'ptz: acao');
      if (acao.startsWith('preset')) return { acao, preset: integer(a.preset, 1, 128, 'ptz: preset') };
      if (a.preset !== undefined) fail('ptz: preset só vale com a ação "preset" ou "preset_seguir"');
      return { acao };
    },
  }],
  ['telao', {
    campos: ['estado'],
    desfaz: true,
    montar: (a) => ({ estado: oneOf(a.estado, ['visivel', 'preto', 'fechar'], 'telao: estado') }),
  }],
  ['letras', {
    campos: ['cena', 'fonte', 'visivel'],
    desfaz: true,
    montar: (a) => ({
      cena: text(a.cena, 80, 'letras: cena'),
      fonte: text(a.fonte, 80, 'letras: fonte'),
      visivel: bool(a.visivel, true, 'letras: visivel'),
    }),
  }],
  ['cronometro', {
    campos: ['ate'],
    montar: (a) => {
      if (typeof a.ate !== 'string' || (a.ate !== 'culto' && !HORA.test(a.ate))) fail('cronometro: ate é "culto" ou uma hora HH:MM');
      return { ate: a.ate };
    },
  }],
  ['agenda', {
    campos: ['estado'],
    desfaz: true,
    montar: (a) => ({ estado: oneOf(a.estado, ['abrir', 'fechar'], 'agenda: estado', 'abrir') }),
  }],
  ['abrir', {
    campos: ['endereco', 'tocar'],
    montar: (a) => {
      const typed = typeof a.endereco === 'string' ? a.endereco.trim() : '';
      // Link do Spotify vira o endereço do aplicativo: abre direto no Spotify do PC.
      const spotify = SPOTIFY_LINK.exec(typed);
      const endereco = spotify ? `spotify:${spotify[1]}:${spotify[2]}` : typed;
      if (!ABRIR.test(endereco)) fail('abrir: endereco é um link do Spotify ou uma página https://');
      return { endereco, tocar: bool(a.tocar, false, 'abrir: tocar') };
    },
  }],
  ['som', {
    campos: ['acao'],
    montar: (a) => {
      if (typeof a.acao !== 'string' || !SOM_ACAO.test(a.acao)) fail('som: acao é o id de uma ação de mesa');
      return { acao: a.acao };
    },
  }],
  ['pix', {
    campos: ['ligar'],
    desfaz: true,
    montar: (a) => ({ ligar: bool(a.ligar, true, 'pix: ligar') }),
  }],
  ['midia', {
    campos: ['de', 'ref', 'link', 'loop', 'som', 'volume'],
    montar: (a) => {
      const de = oneOf(a.de, ['video', 'imagem', 'audio'], 'midia: de');
      if ((a.ref !== undefined) === (a.link !== undefined)) fail('midia: informe ref (arquivo da igreja) ou link (só um dos dois)');
      let origem: Raw;
      if (a.ref !== undefined) {
        origem = { ref: text(a.ref, 200, 'midia: ref') };
      } else {
        if (typeof a.link !== 'string' || a.link.length > 300 || !LINK.test(a.link)) fail('midia: link é um endereço https:// com até 300 caracteres');
        origem = { link: a.link };
      }
      // Os cinco campos sempre; em imagem, loop, som e volume são aceitos e ignorados pela Ponte.
      return {
        de,
        ...origem,
        loop: bool(a.loop, false, 'midia: loop'),
        som: bool(a.som, true, 'midia: som'),
        volume: a.volume === undefined ? 100 : integer(a.volume, 0, 100, 'midia: volume'),
      };
    },
  }],
  ['movimento', {
    campos: ['id'],
    montar: (a) => {
      if (a.id !== null && (typeof a.id !== 'string' || !MOVIMENTO.test(a.id))) {
        fail('movimento: id é o de um movimento salvo, ou null para parar');
      }
      return { id: a.id };
    },
  }],
]);

/** Uma ação reconstruída campo a campo, com os padrões aplicados. Lança `ActionsError`. */
export function normalizeAction(raw: unknown): PonteAction {
  if (!isObject(raw)) fail('cada ação é um objeto com "tipo"');
  const a = raw as Raw;
  const rule = typeof a.tipo === 'string' ? RULES.get(a.tipo) : undefined;
  if (!rule) fail(`tipo de ação desconhecido${typeof a.tipo === 'string' ? ` "${a.tipo.slice(0, 40)}"` : ''}`);
  const tipo = a.tipo as string;
  const { campos, desfaz, montar } = rule as Rule;
  onlyKeys(a, ['tipo', ...campos, ...(desfaz ? ['desfazer_min'] : [])], tipo);
  const out: PonteAction = { tipo, ...montar(a) };
  if (desfaz && a.desfazer_min !== undefined) out.desfazer_min = integer(a.desfazer_min, 1, 120, `${tipo}: desfazer_min`);
  return out;
}

/** A lista de ações de um momento (até 12), cada uma reconstruída. Lança `ActionsError`. */
export function normalizeActions(value: unknown): PonteAction[] {
  if (!Array.isArray(value)) fail('as ações são uma lista');
  const list = value as unknown[];
  if (list.length > MAX_ACTIONS) fail(`até ${MAX_ACTIONS} ações por momento`);
  const out = list.map((raw, i) => {
    try {
      return normalizeAction(raw);
    } catch (error) {
      if (error instanceof ActionsError) throw new ActionsError(`ação ${i + 1}: ${error.message}`);
      throw error;
    }
  });
  const media = mediaLimitProblem(out);
  if (media) fail(media);
  return out;
}

/** O que há de errado na lista, em pt-BR, ou `null` se ela vale (para o validador dos DTOs). */
export function actionsProblem(value: unknown): string | null {
  try {
    normalizeActions(value);
    return null;
  } catch (error) {
    if (error instanceof ActionsError) return error.message;
    throw error;
  }
}

/**
 * As ações como estão guardadas, na ordem de campos do contrato (o JSONB do Postgres
 * não guarda a ordem das chaves). `null` = momento não montado. Nunca lança.
 */
export function storedActions(json: unknown): PonteAction[] | null {
  if (!Array.isArray(json)) return null;
  try {
    return normalizeActions(json);
  } catch {
    return json as PonteAction[];
  }
}

/**
 * A `acoesVersao`: os 12 primeiros caracteres do SHA-1 do JSON das ações ("null" quando
 * o momento não foi montado). Sempre calculada sobre a lista já reconstruída.
 */
export const actionsVersion = (actions: PonteAction[] | null): string =>
  createHash('sha1').update(JSON.stringify(actions)).digest('hex').slice(0, 12);

/**
 * O corpo do `PUT …/moments/:momentId/actions` (seção 5): a lista nova (ou `null`)
 * e a `acoesVersao` que a Ponte tinha quando o operador começou a editar.
 */
export function parseActionsUpdate(body: unknown): { acoes: unknown; base: string } {
  if (!isObject(body)) fail('esperava { "acoes": […] | null, "base": "…" }');
  const b = body as Raw;
  onlyKeys(b, ['acoes', 'base'], 'corpo');
  if (b.acoes === undefined) fail('acoes: informe a lista de ações ou null');
  if (typeof b.base !== 'string' || !/^[0-9a-f]{12}$/.test(b.base)) fail('base: informe a acoesVersao que a Ponte tinha');
  return { acoes: b.acoes, base: b.base as string };
}
