import { expect, it } from "vitest";
import { filesFromDrop } from "./folder-files";

const file = (name: string) => ({ isFile: true, isDirectory: false, name, file: (ok: (f: File) => void) => ok(new File(["x"], name)) });
/** Pasta que, como o navegador, entrega o conteúdo em blocos até um bloco vazio. */
const folder = (name: string, blocks: object[][]) => ({
  isFile: false,
  isDirectory: true,
  name,
  createReader: () => {
    const left = [...blocks, []];
    return { readEntries: (ok: (entries: object[]) => void) => ok(left.shift()!) };
  },
});
const drop = (entries: object[]) => ({ items: entries.map((e) => ({ kind: "file", webkitGetAsEntry: () => e })), files: [] }) as unknown as DataTransfer;

it("pasta do cartão: percorre as subpastas e todos os blocos, sem os arquivos ocultos", async () => {
  const card = folder("DCIM", [[file("IMG_1.jpg"), file(".DS_Store"), file("._IMG_1.jpg")], [folder("100CANON", [[file("IMG_2.jpg")], [file("IMG_3.jpg")]])]]);
  const files = await filesFromDrop(drop([card, file("solta.png")]));
  expect(files.map((f) => f.name)).toEqual(["IMG_1.jpg", "IMG_2.jpg", "IMG_3.jpg", "solta.png"]);
});
