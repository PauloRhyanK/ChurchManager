import type { FaceBox } from "./types";

type Crop = { x: number; y: number; size: number };

/** Quadrado em pixels da foto, centrado no rosto, com `pad` de folga de cada lado e preso dentro da foto. */
export function faceCrop(box: FaceBox, photo: { width: number; height: number }, pad = 0.35): Crop {
  const w = box.width * photo.width;
  const h = box.height * photo.height;
  const size = Math.round(Math.min(Math.max(w, h) * (1 + 2 * pad), photo.width, photo.height));
  const place = (center: number, side: number) => Math.round(Math.min(Math.max(center - size / 2, 0), side - size));
  return {
    x: place(box.left * photo.width + w / 2, photo.width),
    y: place(box.top * photo.height + h / 2, photo.height),
    size,
  };
}
