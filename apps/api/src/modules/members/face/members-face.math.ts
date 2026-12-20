export function norm(v: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  return Math.sqrt(s);
}

export function normalize(v: ArrayLike<number>): Float32Array {
  const n = norm(v) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

/** Média dos vetores já normalizados, normalizada de novo. */
export function meanVector(vectors: ArrayLike<number>[]): Float32Array {
  const dim = vectors[0].length;
  const sum = new Float32Array(dim);
  for (const raw of vectors) {
    const v = normalize(raw);
    for (let i = 0; i < dim; i++) sum[i] += v[i];
  }
  return normalize(sum);
}

/** Similaridade de cosseno entre dois vetores unitários (produto escalar). */
export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
