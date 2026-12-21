/** Uma linha da tela de aceite: uma peça do pedido. */
export type AcceptRow = {
  requestItemId: string;
  create: boolean;
  title: string;
  assigneeId: string;
  dueDate: string;
};

/** Corpo de `POST /requests/:id/accept` (`AcceptRequestDto`). */
export type AcceptBody = {
  items: { requestItemId: string; create: boolean; title?: string; assigneeId?: string; dueDate?: string }[];
  note?: string;
};

/**
 * Corpo campo a campo. Peça desmarcada vai só com `create: false`; título, responsável e prazo
 * vazios não vão (a API usa o padrão); a nota é aparada e some se ficar vazia.
 */
export function buildAcceptBody(rows: AcceptRow[], note: string): AcceptBody {
  const items = rows.map((row) => {
    if (!row.create) return { requestItemId: row.requestItemId, create: false };
    const item: AcceptBody["items"][number] = { requestItemId: row.requestItemId, create: true };
    const title = row.title.trim();
    if (title) item.title = title;
    if (row.assigneeId) item.assigneeId = row.assigneeId;
    if (row.dueDate) item.dueDate = row.dueDate;
    return item;
  });
  const body: AcceptBody = { items };
  const text = note.trim();
  if (text) body.note = text;
  return body;
}
