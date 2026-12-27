export const MAX_TAG_NAME = 60;
export const MAX_TAGS_PER_ASSET = 20;

/** Apara, junta espaços repetidos e corta em 60 caracteres. */
export function cleanTagName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_NAME).trim();
}

/** Nome em minúsculas e sem acento: grafias que só diferem nisso são a mesma etiqueta. */
export function tagSlug(name: string): string {
  return cleanTagName(name)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Limpa, tira as vazias e fica com uma por slug (a primeira grafia vence). */
export function uniqueTagNames(raw: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const name = cleanTagName(item);
    if (!name) continue;
    const slug = tagSlug(name);
    if (seen.has(slug)) continue;
    seen.add(slug);
    result.push(name);
  }
  return result;
}
