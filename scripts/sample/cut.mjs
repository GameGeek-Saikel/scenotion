import { channel } from "../../src/narration/audioModel.ts";
import { specials } from "./design.mjs";

export const tracks = {
  videoTracks: [{ name: "镜头 · Picture" }, { name: "片名与标注 · Titles" }, { name: "花粉 · Pollen" }],
  audioTracks: [
    { name: "风声 · Canopy" },
    { name: "气流 · Air", mix: { ...channel(), pan: -12 } },
    { name: "落点 · Seeds", mix: { ...channel(), pan: 14 } },
  ],
  voiceTrack: { name: "双语旁白 · Voice" },
  master: { ...channel(), db: 3, limiter: true, ceiling: -1.5 },
};
const macro = new Map([
  [0, 0],
  [2, 6.5],
  [21, 13],
]);
const ease = (time, value) => ({ time, value, ease: "smooth" });
const fade = [ease(0, 0), ease(1.2, 100), ease(7.2, 100), ease(9, 0)];

export function picture(i, movie) {
  const id = "view-" + i;
  const start = macro.get(i);
  if (start !== undefined)
    return {
      id,
      source: movie,
      in: start,
      out: start + 6.3,
      speed: 0.7,
      dynamicZoom: { from: i === 2 ? 124 : 100, to: i === 2 ? 105 : 112, start, end: start + 6.3 },
      grade: [
        { name: "01 · Negative", exposure: i === 0 ? -0.28 : -0.15, highlights: -26, shadows: 9, saturation: 84 },
        {
          name: "02 · Honey",
          bands: { yellow: [-5, -9, 5], green: [12, -35, -6] },
          curves: {
            y: [
              [0, 0.012],
              [0.24, 0.196],
              [0.68, 0.72],
              [1, 0.97],
            ],
          },
          temperature: i === 21 ? -3 : 4,
        },
        {
          name: "03 · Falloff",
          window: { shape: "ellipse", x: 52, y: 48, width: 86, height: 91, feather: 68, invert: true },
          exposure: -0.72,
        },
      ],
    };
  if (i === 23) return { id, source: "SeedTitles", in: 9, out: 18, speed: 1 };
  const source = i === 15 ? "CodeSeedAlgorithm" : specials[i] ? "project/" + specials[i] : "Phyllotaxis";
  return {
    id,
    source,
    in: 0,
    out: 9,
    speed: 1,
    ...(source === "Phyllotaxis" && { variables: { shotNumber: i + 1 } }),
    ...([1, 22].includes(i) && { grade: [{ name: "Amber", temperature: 3, saturation: 92, contrast: 1.04 }] }),
    ...([3, 20].includes(i) && { grade: [{ name: "Bronze", vibrance: 12, highlights: -14, contrast: 1.05 }] }),
  };
}

export const overlays = [
  { id: "opening", lane: 1, source: "SeedTitles" },
  { id: "floret", lane: 1, gap: 9, source: "project/focus", keys: { opacity: fade, x: [ease(0, -19), ease(9, -9)] } },
  { id: "linear", lane: 1, gap: (12 - 3) * 9, source: "project/linear" },
  { id: "root", lane: 1, gap: 9, source: "project/root" },
  ...[0, 2, 3, 20, 21].map((shot, i, shots) => ({
    id: "pollen-" + shot,
    source: "project/pollen",
    lane: 2,
    gap: i ? (shot - shots[i - 1] - 1) * 9 : 0,
    keys: { opacity: fade },
    transform: { rotate: i % 2 ? 15 : -9, zoom: 112 },
  })),
].map((item) => ({ in: 0, out: 9, speed: 1, ...item }));

export function sound(bed, gust, husk) {
  return [
    { id: "canopy", lane: 0, source: bed, start: 0, out: 216, gainDb: -6 },
    ...[4, 10, 13, 19, 21, 23].map((i) => ({
      id: "air-" + i,
      lane: 1,
      source: gust,
      start: 9 * i - 1.1,
      out: 3,
      gainDb: -13,
    })),
    ...[2, 3, 5].flatMap((rays, i) =>
      Array.from({ length: rays * 2 + 1 }, (_, n) => ({
        id: "tap-" + i + "-" + n,
        lane: 2,
        source: husk,
        start: (6 + i) * 9 + (4 * n) / rays,
        out: 0.32,
        gainDb: n % rays ? -7 : -3,
      })),
    ),
  ].map((item) => ({ in: 0, speed: 1, role: "sfx", ...item }));
}
