// Culto montado: o catálogo do que a igreja tem, publicado pela Ponte para o painel
// oferecer as opções pelo nome. Contrato em docs/api/ponte-acoes.md, seção 2.
// Módulo puro, como `actions.ts` (de onde vêm as regras das ações).
import { createHash } from 'node:crypto';
import { ActionsError, MAX_ACTIONS, PonteAction, fail, integer, isObject, mediaLimitProblem, normalizeAction, oneOf, onlyKeys, text } from './actions';

export const CATALOG_MAX_BYTES = 256 * 1024;
const MAX_ITEMS = 300;
const MAX_MOMENTS = 40;
const MAX_TEXT = 200;
const COR = /^#[0-9a-fA-F]{6}$/;

type Raw = Record<string, unknown>;
interface Named {
  id: string;
  nome: string;
}

export interface PonteCatalog {
  formato: 1;
  ponteVersao: string | null;
  luz: (Named & { cor: string | null; grupo: 'culto' | 'teatro' })[];
  templo: { luzes: Named[]; grupos: Named[]; cenas: Named[] };
  camera: Named[];
  letras: Named[];
  ptz: { preset: number; nome: string }[];
  som: Named[];
  midias: { ref: string; nome: string; de: 'video' | 'imagem' | 'audio' }[];
  movimentos: Named[];
  momentos: (Named & { acoes: PonteAction[] })[];
}

/** Uma lista do catálogo: ausente vale vazia; cada item é um objeto, reconstruído por `build`. */
function list<T>(value: unknown, where: string, max: number, build: (item: Raw, at: string) => T): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail(`${where}: esperava uma lista`);
  const items = value as unknown[];
  if (items.length > max) fail(`${where}: até ${max} itens`);
  return items.map((item, i) => {
    const at = `${where}[${i}]`;
    if (!isObject(item)) fail(`${at}: esperava um objeto`);
    return build(item as Raw, at);
  });
}

/** `id` e `ref` são referências (1 a 200); `nome` é só o que a tela mostra (até 200, pode vir vazio). */
const ident = (value: unknown, what: string) => text(value, MAX_TEXT, what);
const label = (value: unknown, what: string) => text(value, MAX_TEXT, what, 0);

const named = (item: Raw, at: string): Named => {
  onlyKeys(item, ['id', 'nome'], at);
  return { id: ident(item.id, `${at}.id`), nome: label(item.nome, `${at}.nome`) };
};

/** As ações de um momento padrão da Ponte: a inválida é descartada, sem recusar o catálogo. */
function validActions(value: unknown, at: string): PonteAction[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail(`${at}: esperava uma lista`);
  const out: PonteAction[] = [];
  for (const raw of value as unknown[]) {
    try {
      const action = normalizeAction(raw);
      // Mídia além do limite do momento também é descartada, como ação inválida.
      if (mediaLimitProblem([...out, action]) === null) out.push(action);
    } catch (error) {
      if (!(error instanceof ActionsError)) throw error;
    }
  }
  return out.slice(0, MAX_ACTIONS);
}

/** O catálogo reconstruído campo a campo. Lança `ActionsError` (400) em qualquer erro de formato. */
export function normalizeCatalog(body: unknown): PonteCatalog {
  if (!isObject(body)) fail('catálogo: esperava um objeto');
  const b = body as Raw;
  onlyKeys(b, ['formato', 'ponteVersao', 'luz', 'templo', 'camera', 'letras', 'ptz', 'som', 'midias', 'movimentos', 'momentos'], 'catálogo');
  if (b.formato !== undefined && b.formato !== 1) fail('catálogo: formato desconhecido (esperado 1)');
  const templo = b.templo === undefined ? {} : b.templo;
  if (!isObject(templo)) fail('templo: esperava um objeto');
  const t = templo as Raw;
  onlyKeys(t, ['luzes', 'grupos', 'cenas'], 'templo');
  return {
    formato: 1,
    ponteVersao: b.ponteVersao === undefined || b.ponteVersao === null ? null : text(b.ponteVersao, MAX_TEXT, 'ponteVersao'),
    luz: list(b.luz, 'luz', MAX_ITEMS, (item, at) => {
      onlyKeys(item, ['id', 'nome', 'cor', 'grupo'], at);
      if (item.cor !== undefined && item.cor !== null && (typeof item.cor !== 'string' || !COR.test(item.cor))) {
        fail(`${at}.cor: use #rrggbb ou null`);
      }
      return {
        id: ident(item.id, `${at}.id`),
        nome: label(item.nome, `${at}.nome`),
        cor: (item.cor as string | null | undefined) ?? null,
        grupo: oneOf(item.grupo, ['culto', 'teatro'], `${at}.grupo`, 'culto'),
      };
    }),
    templo: {
      luzes: list(t.luzes, 'templo.luzes', MAX_ITEMS, named),
      grupos: list(t.grupos, 'templo.grupos', MAX_ITEMS, named),
      cenas: list(t.cenas, 'templo.cenas', MAX_ITEMS, named),
    },
    camera: list(b.camera, 'camera', MAX_ITEMS, named),
    letras: list(b.letras, 'letras', MAX_ITEMS, named),
    ptz: list(b.ptz, 'ptz', MAX_ITEMS, (item, at) => {
      onlyKeys(item, ['preset', 'nome'], at);
      return { preset: integer(item.preset, 1, 128, `${at}.preset`), nome: label(item.nome, `${at}.nome`) };
    }),
    som: list(b.som, 'som', MAX_ITEMS, named),
    midias: list(b.midias, 'midias', MAX_ITEMS, (item, at) => {
      onlyKeys(item, ['ref', 'nome', 'de'], at);
      return {
        ref: ident(item.ref, `${at}.ref`),
        nome: label(item.nome, `${at}.nome`),
        de: oneOf(item.de, ['video', 'imagem', 'audio'], `${at}.de`),
      };
    }),
    movimentos: list(b.movimentos, 'movimentos', MAX_ITEMS, named),
    momentos: list(b.momentos, 'momentos', MAX_MOMENTS, (item, at) => {
      onlyKeys(item, ['id', 'nome', 'acoes'], at);
      return {
        id: ident(item.id, `${at}.id`),
        nome: label(item.nome, `${at}.nome`),
        acoes: validActions(item.acoes, `${at}.acoes`),
      };
    }),
  };
}

/** O catálogo guardado, na ordem de campos do contrato (o JSONB não guarda a ordem). Nunca lança. */
export function storedCatalog(json: unknown): PonteCatalog | null {
  if (!isObject(json)) return null;
  try {
    return normalizeCatalog(json);
  } catch {
    return json as unknown as PonteCatalog;
  }
}

/** A `version` do catálogo: os 12 primeiros caracteres do SHA-1 do catálogo guardado. */
export const catalogVersion = (catalog: PonteCatalog): string =>
  createHash('sha1').update(JSON.stringify(catalog)).digest('hex').slice(0, 12);
