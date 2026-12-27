const isHidden = (name: string) => name.startsWith(".");

/** Sem os arquivos ocultos que o cartão traz (`.DS_Store`, `._IMG_1.jpg`). */
export const visibleFiles = (files: Iterable<File>): File[] => Array.from(files).filter((f) => !isHidden(f.name));

const readFile = (entry: FileSystemFileEntry) => new Promise<File>((ok, fail) => entry.file(ok, fail));

/** `readEntries` entrega a pasta em blocos (100 no Chrome); o bloco vazio diz que acabou. */
async function readFolder(entry: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = entry.createReader();
  const out: FileSystemEntry[] = [];
  for (;;) {
    const block = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
    if (block.length === 0) return out;
    out.push(...block);
  }
}

async function walk(entry: FileSystemEntry): Promise<File[]> {
  if (isHidden(entry.name)) return [];
  if (entry.isFile) return [await readFile(entry as FileSystemFileEntry)];
  const children = await readFolder(entry as FileSystemDirectoryEntry);
  return (await Promise.all(children.map(walk))).flat();
}

/** Arquivos soltos na página, com o conteúdo das pastas (e subpastas) no lugar delas. */
export async function filesFromDrop(data: DataTransfer): Promise<File[]> {
  // Tudo o que vem do evento é lido antes do primeiro `await`: depois dele o navegador esvazia `data`.
  const loose = visibleFiles(data.files);
  const entries = Array.from(data.items).flatMap((item) => (item.kind === "file" ? (item.webkitGetAsEntry?.() ?? []) : []));
  return entries.length ? (await Promise.all(entries.map(walk))).flat() : loose;
}
