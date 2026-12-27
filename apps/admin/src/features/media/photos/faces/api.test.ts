import { expect, test } from "vitest";
import { enrollFormData } from "./api";

test("o corpo do cadastro é montado campo a campo e só leva a data quando ela foi pedida", () => {
  const file = new Blob(["x"], { type: "image/jpeg" });
  expect([...enrollFormData({ memberId: "m-1", method: "IN_PERSON", file }).keys()].sort()).toEqual(["file", "memberId", "method"]);
  expect([...enrollFormData({ memberId: "m-1", method: "DOCUMENT", birthDate: "1990-05-01", file }).keys()].sort()).toEqual([
    "birthDate",
    "file",
    "memberId",
    "method",
  ]);
});
