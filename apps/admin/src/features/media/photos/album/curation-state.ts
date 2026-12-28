import type { AlbumExclusion, AlbumPhoto, AlbumPhotoAction, AlbumPhotoView } from "../types";

/** Uma ação da curadoria que dá para desfazer (apagar não dá). */
export type CurationOp = { action: Exclude<AlbumPhotoAction, "DELETE">; ids: string[]; reason?: AlbumExclusion };
export type CurationMark = Pick<AlbumPhoto, "id" | "highlight" | "excluded" | "excludeReason"> & Partial<Pick<AlbumPhoto, "removalRequest">>;

/** `D` alterna o destaque; `X` alterna "fora da oferta" com o último motivo usado, e pergunta na primeira vez. */
export function keyOp(key: "D" | "X", photo: AlbumPhoto, lastReason: AlbumExclusion | null): CurationOp | "ASK_REASON" {
  const ids = [photo.id];
  if (key === "D") return { action: photo.highlight ? "UNHIGHLIGHT" : "HIGHLIGHT", ids };
  if (photo.excluded) return { action: "RESTORE", ids };
  return lastReason ? { action: "EXCLUDE", ids, reason: lastReason } : "ASK_REASON";
}

/** Tirar da oferta e devolver decidem o pedido de retirada. */
const settled = (photo: CurationMark) => (photo.removalRequest ? { removalRequest: null } : {});

/** Como a foto fica depois da ação; a mesma referência se a ação não a muda. */
export function applyOp<T extends CurationMark>(photo: T, op: CurationOp): T {
  if (!op.ids.includes(photo.id)) return photo;
  switch (op.action) {
    case "HIGHLIGHT":
      return photo.highlight ? photo : { ...photo, highlight: true };
    case "UNHIGHLIGHT":
      return photo.highlight ? { ...photo, highlight: false } : photo;
    case "EXCLUDE": {
      const excludeReason = op.reason ?? null;
      return photo.excluded && photo.excludeReason === excludeReason && !photo.removalRequest
        ? photo
        : { ...photo, excluded: true, excludeReason, ...settled(photo) };
    }
    case "RESTORE":
      return photo.excluded || photo.removalRequest ? { ...photo, excluded: false, excludeReason: null, ...settled(photo) } : photo;
  }
}

/** As ações que devolvem cada foto ao que era em `before`; nada para a foto que `op` não mudou. */
export function undoOps(op: CurationOp, before: CurationMark[]): CurationOp[] {
  const changed = before.filter((p) => applyOp(p, op) !== p);
  if (changed.length === 0) return [];
  if (op.action === "HIGHLIGHT" || op.action === "UNHIGHLIGHT") {
    return [{ action: op.action === "HIGHLIGHT" ? "UNHIGHLIGHT" : "HIGHLIGHT", ids: changed.map((p) => p.id) }];
  }
  const out: CurationOp[] = [];
  const offered = changed.filter((p) => !p.excluded);
  if (offered.length) out.push({ action: "RESTORE", ids: offered.map((p) => p.id) });
  const byReason = new Map<AlbumExclusion, string[]>();
  for (const p of changed) {
    if (p.excluded) byReason.set(p.excludeReason ?? "OTHER", [...(byReason.get(p.excludeReason ?? "OTHER") ?? []), p.id]);
  }
  for (const [reason, ids] of byReason) out.push({ action: "EXCLUDE", ids, reason });
  return out;
}

/** Se a foto ainda cabe na visão aberta (a API filtra igual; aqui vale para o que mudou na tela). */
export function inView(photo: AlbumPhoto, view: AlbumPhotoView): boolean {
  if (view === "offered") return !photo.excluded;
  if (view === "excluded") return photo.excluded;
  if (view === "highlights") return photo.highlight;
  if (view === "autoExcluded") return photo.autoExcluded && photo.excluded;
  if (view === "removalRequested") return Boolean(photo.removalRequest);
  if (view === "withPeople") return photo.people > 0;
  return true;
}
