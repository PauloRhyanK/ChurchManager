import { expect, test } from "vitest";
import { faceCrop } from "./face-crop";

test("o recorte é um quadrado com folga, preso dentro da foto", () => {
  expect(faceCrop({ left: 0.4, top: 0.4, width: 0.1, height: 0.2 }, { width: 1600, height: 1000 }, 0)).toEqual({ x: 620, y: 400, size: 200 });
  const corner = faceCrop({ left: 0, top: 0, width: 0.1, height: 0.1 }, { width: 1600, height: 1000 }, 0.5);
  expect([corner.x, corner.y, corner.x + corner.size <= 1600, corner.y + corner.size <= 1000]).toEqual([0, 0, true, true]);
  // Rosto maior que o lado menor da foto: o quadrado não passa dela.
  expect(faceCrop({ left: 0, top: 0, width: 0.9, height: 1 }, { width: 1600, height: 1000 }).size).toBe(1000);
});
