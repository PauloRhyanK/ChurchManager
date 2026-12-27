import {
  ADULT_AGE,
  CHILD_AGE,
  MATCH_AUTO_SIMILARITY,
  MATCH_MIN_SIMILARITY,
  REFERENCE_MIN_BRIGHTNESS,
  REFERENCE_MIN_SHARPNESS,
} from './face-constants';
import { byAreaDesc, type EngineFace } from './engine/face-engine';

/** Anos completos, em UTC (a data de nascimento é uma coluna `@db.Date`). */
export function ageOn(birthDate: Date, on: Date): number {
  const years = on.getUTCFullYear() - birthDate.getUTCFullYear();
  const months = on.getUTCMonth() - birthDate.getUTCMonth();
  const before = months < 0 || (months === 0 && on.getUTCDate() < birthDate.getUTCDate());
  return before ? years - 1 : years;
}

/** Sem data, não dá para dizer que é maior: `false`. */
export const isAdult = (birthDate: Date | null, on = new Date()): boolean => !!birthDate && ageOn(birthDate, on) >= ADULT_AGE;

/** O meio da faixa que o motor devolve; `null` sem faixa. */
export function estimatedAge(face: Pick<EngineFace, 'ageLow' | 'ageHigh'>): number | null {
  if (face.ageLow === undefined || face.ageHigh === undefined) return null;
  return (face.ageLow + face.ageHigh) / 2;
}

/**
 * `minors` sai do índice (rosto sem faixa de idade conta como menor). `autoExclude`: criança em
 * primeiro plano, a foto inteira sai da oferta e nenhum rosto dela fica.
 */
export function classifyPhotoFaces(
  faces: EngineFace[],
  opts: { minorOverride: boolean },
): { autoExclude: boolean; minors: EngineFace[]; indexed: EngineFace[] } {
  const [biggest] = [...faces].sort(byAreaDesc);
  const biggestAge = biggest ? estimatedAge(biggest) : null;
  const autoExclude = !opts.minorOverride && biggestAge !== null && biggestAge < CHILD_AGE;
  const minors = faces.filter((f) => {
    const age = estimatedAge(f);
    return age === null || age < ADULT_AGE;
  });
  return { autoExclude, minors, indexed: autoExclude ? [] : faces.filter((f) => !minors.includes(f)) };
}

export function similarityBand(similarity: number | null): 'HIGH' | 'MEDIUM' | null {
  if (similarity === null || similarity < MATCH_MIN_SIMILARITY) return null;
  return similarity >= MATCH_AUTO_SIMILARITY ? 'HIGH' : 'MEDIUM';
}

export type ReferenceRefusal = 'NO_FACE' | 'MANY_FACES' | 'POOR_QUALITY';
export const REFERENCE_REFUSAL: Record<ReferenceRefusal, string> = {
  NO_FACE: 'Não encontramos um rosto na foto.',
  MANY_FACES: 'Há mais de um rosto na foto.',
  POOR_QUALITY: 'A foto está escura ou borrada.',
};

export function checkReferenceFaces(faces: EngineFace[]): ReferenceRefusal | null {
  if (faces.length === 0) return 'NO_FACE';
  if (faces.length > 1) return 'MANY_FACES';
  const [face] = faces;
  return face.sharpness < REFERENCE_MIN_SHARPNESS || face.brightness < REFERENCE_MIN_BRIGHTNESS ? 'POOR_QUALITY' : null;
}

/** `faceId` é o id do `MediaFace`, não o do motor. */
export type MatchHit = { faceId: string; albumPhotoId: string; similarity: number };
/** Ligação `PENDING` ou `CONFIRMED` de outra pessoa no mesmo rosto. `auto`: confirmada só pelo motor. */
export type FaceClaim = { id: string; auto: boolean };
export type PlannedMatch = MatchHit & { status: 'CONFIRMED' | 'PENDING' };

/**
 * O que a busca de uma pessoa grava. Ligação que já existe não é reescrita. Rosto já ligado a outra
 * pessoa nunca passa direto: a nova nasce a conferir e a que o motor confirmou sozinho volta (`demote`).
 */
export function planMemberMatches(input: {
  hits: MatchHit[];
  existingPhotoIds: Set<string>;
  claims: Map<string, FaceClaim[]>;
}): { create: PlannedMatch[]; demote: string[] } {
  const best = new Map<string, MatchHit>();
  for (const h of input.hits) {
    if (h.similarity < MATCH_MIN_SIMILARITY) continue;
    if ((best.get(h.albumPhotoId)?.similarity ?? -1) < h.similarity) best.set(h.albumPhotoId, h);
  }
  const create: PlannedMatch[] = [];
  const demote: string[] = [];
  for (const h of best.values()) {
    if (input.existingPhotoIds.has(h.albumPhotoId)) continue;
    const others = input.claims.get(h.faceId) ?? [];
    create.push({ ...h, status: h.similarity >= MATCH_AUTO_SIMILARITY && others.length === 0 ? 'CONFIRMED' : 'PENDING' });
    demote.push(...others.filter((o) => o.auto).map((o) => o.id));
  }
  return { create, demote };
}
