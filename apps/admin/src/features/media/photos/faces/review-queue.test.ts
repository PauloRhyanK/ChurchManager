import { expect, test } from "vitest";
import { answerForKey, chunk, groupByMember } from "./review-queue";
import type { MatchItem } from "./types";

test("atalhos da conferência, lotes de até 100 e agrupamento por pessoa", () => {
  expect(["s", "S", "n", " ", "x"].map(answerForKey)).toEqual(["CONFIRM", "CONFIRM", "REJECT", "SKIP", null]);
  expect(chunk(Array.from({ length: 250 }, (_, i) => i), 100).map((c) => c.length)).toEqual([100, 100, 50]);
  const item = (id: string, memberId: string) => ({ id, member: { id: memberId, name: memberId } }) as MatchItem;
  expect(groupByMember([item("1", "m1"), item("2", "m2"), item("3", "m1")]).map((g) => [g.member.id, g.items.length])).toEqual([
    ["m1", 2],
    ["m2", 1],
  ]);
});
