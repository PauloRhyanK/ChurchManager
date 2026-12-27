import { expect, it } from "vitest";
import { daysText, delta, presetRange, rateText } from "./format";

it('atalhos de período; média sem casos vira "poucos dados"; subir é bom para entregas e ruim para tempo', () => {
  expect(presetRange("90d", "2026-12-20")).toEqual({ from: "2026-09-21", to: "2026-12-20" });
  expect([presetRange("30d", "2026-12-20").from, presetRange("year", "2026-12-20").from]).toEqual(["2026-11-20", "2026-01-01"]);
  expect([daysText(null), daysText(9.4), daysText(1), rateText(0.8), rateText(null)]).toEqual(["poucos dados", "9,4 dias", "1 dia", "80%", "poucos dados"]);
  expect(delta(48, 39, "up")).toEqual({ change: "+9 sobre o período anterior", changeType: "positive" });
  expect(delta(9.4, 11.2, "down")).toEqual({ change: "-1,8 sobre o período anterior", changeType: "positive" });
  expect(delta(0.72, 0.8, "up", "rate")).toEqual({ change: "-8 pontos sobre o período anterior", changeType: "negative" });
  expect(delta(5, 5, "up")).toEqual({ change: "igual ao período anterior", changeType: "neutral" });
  expect(delta(48, undefined, "up")).toEqual({});
  expect(delta(48, null, "up")).toEqual({});
});
