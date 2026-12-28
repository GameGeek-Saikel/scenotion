import { describe, expect, it } from "vitest";
import { channel, dbGain, equalizer, eqTypes, eqTypeOf, Strip, reduction, toDb } from "../src/narration/mixer";
import { Meter } from "../src/narration/loudness";
import { PeakHold } from "../src/narration/metering";
import { applyPreset } from "../src/narration/presets";
import { validateScript } from "../server/storage";
import { parseCube, grade } from "../src/narration/color";
import { wrapCue } from "../src/narration/captions";
import type { ProjectSettings } from "../src/narration/projectSettings";

const tone = (hz: number, rate = 48000, seconds = 1) =>
  Float32Array.from(
    { length: rate * seconds },
    (_, i) => 0.1 * Math.sin((2 * Math.PI * hz * i) / rate),
  );
function rms(signal: Float32Array) {
  const tail = signal.subarray(signal.length / 2);
  return toDb(Math.sqrt(tail.reduce((n, x) => n + x * x, 0) / tail.length));
}

describe("mixer", () => {
  it("keeps stereo EQ channels separate and pans a mono track after its single-channel processing", () => {
    const left = tone(1000);
    const monoReference = left.slice();
    const right = new Float32Array(left.length);
    const settings: ReturnType<typeof channel> = { ...channel(), eq: true, trim: -6, order: ["eq"] };
    new Strip(48000, settings).process(left, right);
    new Strip(48000, settings).process(monoReference, undefined);
    expect(rms(left)).toBeCloseTo(rms(monoReference), 4);
    expect(right.every((sample) => sample === 0)).toBe(true);

    const mono = tone(1000);
    const stereoOutput = new Float32Array(mono.length);
    const panned = new Strip(48000, { ...channel(), order: ["pan"], pan: 100 });
    panned.process(mono, stereoOutput, mono.length, undefined, undefined, true);
    expect(mono.every((sample) => sample === 0)).toBe(true);
    expect(rms(stereoOutput)).toBeCloseTo(rms(tone(1000)), 1);
  });

  it("holds each channel's peak for 1.5 seconds and releases at 12 dB per second", () => {
    const left = new PeakHold();
    const right = new PeakHold();
    expect(left.push(-6, 0)).toBe(-6);
    expect(right.push(-18, 0)).toBe(-18);
    expect(left.push(-42, 1.5)).toBe(-6);
    expect(right.push(-12, 1.5)).toBe(-12);
    expect(left.push(-42, 2)).toBe(-12);
    expect(left.push(-42, 2.5)).toBe(-18);
    expect(right.push(-42, 2.5)).toBe(-12);
    expect(left.push(-19, 3)).toBe(-19);
    expect(left.push(-42, 4)).toBe(-19);
  });

  it("applies the chosen order before the fader", () => {
    const c = {
      ...channel(),
      eq: true,
      trim: 12,
      dynamics: true,
      compressor: false,
      limiter: true,
      ceiling: -24,
    };
    const first = tone(1200),
      second = first.slice();
    new Strip(48000, { ...c, order: ["eq", "dynamics"] }).process(first, undefined);
    new Strip(48000, { ...c, order: ["dynamics", "eq"] }).process(second, undefined);
    expect(rms(second) - rms(first)).toBeGreaterThan(8);
  });
  it("keeps disabled slots and rejects duplicate effect types", () => {
    const mix = channel();
    const project = { version: 1, project: "demo", lines: [], audioTracks: [{ mix }] };
    mix.order = ["pan", "normalize", "eq"];
    mix.panEnabled = false;
    mix.pan = 100;
    const signal = tone(1000),
      right = signal.slice();
    new Strip(48000, mix).process(signal, right);
    expect(signal).toEqual(right);
    expect(validateScript("demo", project)).toEqual(project);
    mix.order.push("eq");
    expect(() => validateScript("demo", project)).toThrow();
  });
  it("uses the external detector without mixing its audio into the strip", () => {
    const mix = { ...channel(), dynamics: true, threshold: -35, sidechain: 1 };
    const a = tone(440),
      b = a.slice(),
      key = tone(880);
    new Strip(48000, mix).process(a, undefined, a.length, key);
    new Strip(48000, mix).process(b, undefined);
    expect(rms(a)).toBeLessThan(rms(b) - 6);
    expect(b).toEqual(tone(440));
  });
  it("boosts the selected side of a shelf filter", () => {
    for (const shape of ["lowShelf", "highShelf"] as const) {
      const c = channel();
      c.eq = true;
      c.bands.forEach((b, i) => (b.on = i === 2));
      Object.assign(c.bands[2], { shape, hz: 1000, q: 0.71, db: 6 });
      const lo = tone(80),
        hi = tone(10000);
      new Strip(48000, c).process(lo, hi);
      expect(rms(lo) - rms(hi)).toBeCloseTo(shape === "lowShelf" ? 6 : -6, 1);
    }
  });
  it("applies and persists selectable cutoff shapes on middle bands", () => {
    for (const shape of ["highPass", "lowPass"] as const) {
      const mix = { ...channel(), eq: true };
      mix.bands.forEach((band, index) => (band.on = index === 2));
      Object.assign(mix.bands[2], { shape, hz: 1000, slope: 18 });
      const project = { version: 1, project: "demo", lines: [], audioTracks: [{ mix }] };
      expect(validateScript("demo", project)).toEqual(project);
      const lo = tone(100),
        hi = tone(10000);
      new Strip(48000, mix).process(lo, hi);
      expect(shape === "highPass" ? rms(hi) - rms(lo) : rms(lo) - rms(hi)).toBeGreaterThan(40);
    }
  });
  it("gives the four hardware EQ types distinct response curves", () => {
    const bands = channel().bands.map((b, i) => ({
      ...b,
      on: i === 2,
      shape: "peak" as const,
      hz: 1200,
      db: 9,
      q: 3,
    }));
    const response = eqTypes.map((type) =>
      [800, 1200, 1800]
        .map((hz) =>
          toDb(equalizer(48000, bands, type)[0].magnitude((2 * Math.PI * hz) / 48000)).toFixed(2),
        )
        .join("|"),
    );
    expect(new Set(response).size).toBe(4);
    expect(eqTypeOf({})).toBe("digital");
    expect(eqTypeOf({ proportionalQ: true })).toBe("focusrite");
  });
  it("recalls the VO bands independently and keeps fader edits local", () => {
    const vo = channel(true);
    const a = applyPreset({ ...channel(), db: -8 }, { type: "eq", name: "voice", mix: vo });
    expect(a).toMatchObject({ deEss: false, dynamics: false, db: -8, eq: true });
    expect(a.bands.map((b) => b.hz)).toEqual([70, 102, 1200, 3600, 6300, 22000]);
    a.bands[1].hz = 120;
    expect(vo.bands[1].hz).toBe(102);
    expect(reduction(-3, vo)).toEqual(9);
    const signal = tone(1200);
    new Strip(48000, { ...vo, deEss: false, dynamics: false }).process(signal, undefined);
    expect(rms(signal) - rms(tone(1200))).toBeCloseTo(3, 0);
  });
  it("attenuates sibilance selectively and bypasses the whole chain while keeping fader gain", () => {
    const s = channel(true);
    const a = tone(8020),
      b = tone(500);
    for (const x of [a, b])
      new Strip(48000, { ...s, eq: false, dynamics: false }).process(x, undefined);
    expect(rms(a)).toBeLessThan(rms(b) - 10);
    const left = tone(500),
      right = left.slice();
    const settings = { ...s, db: -6, bypass: true, pan: 100 };
    const strip = new Strip(48000, settings);
    strip.process(left, right);
    expect(rms(left)).toBeCloseTo(rms(b) - 6, 1);
    expect(rms(right)).toBeCloseTo(rms(b) - 6, 1);
    strip.configure({ ...settings, bypass: false });
    strip.process(left, right);
    expect(rms(left)).toBeLessThan(-100);
  });
  it.each([44100, 48000, 96000])(
    "measures a 1 kHz stereo reference at %i Hz and gates silence",
    (rate) => {
      const meter = new Meter(rate),
        mono = new Meter(rate);
      const signal = tone(1000, rate, 3);
      const result = meter.push(signal, signal)!;
      expect(result.short).toBeCloseTo(-20, 1);
      expect(result.integrated).toBeCloseTo(-20, 1);
      expect(mono.push(signal)!.integrated).toBeCloseTo(-23, 1);
      const gap = new Float32Array(rate * 5);
      expect(meter.push(gap)!.integrated).toBeGreaterThan(-20.5);
      const ungated = new Meter(rate, false);
      ungated.push(signal, signal);
      expect(ungated.push(gap)!.integrated).toBeLessThan(-24);
    },
  );
  it("matches live and offline block sizes with adaptive gain and compression", () => {
    const c = { ...channel(true), normalize: true, threshold: -26 };
    const live = new Strip(48000, c),
      render = new Strip(48000, c);
    const a = tone(1100, 48000, 4),
      b = a.slice();
    for (let i = 0; i < a.length; i += 128) live.process(a.subarray(i, i + 128), undefined);
    render.process(b, undefined);
    expect(a.every((x, i) => x === b[i])).toBe(true);
    expect(dbGain(rms(a))).toBeGreaterThan(0);
  });
  it("reduces only strong dynamic EQ bands and estimates intersample peaks", () => {
    const c = { ...channel(), eq: true };
    for (const [i, b] of c.bands.entries()) {
      b.on = i === 2;
      b.db = 0;
    }
    Object.assign(c.bands[2], { dynamic: 12, threshold: -45 });
    const signal = tone(1200),
      quiet = tone(1200).map((x) => x * 0.01);
    new Strip(48000, c).process(signal, undefined);
    new Strip(48000, c).process(quiet, undefined);
    expect(rms(signal)).toBeLessThan(-32);
    expect(rms(quiet)).toBeCloseTo(-63, 0);
    const intersample = Float32Array.from({ length: 48000 }, (_, i) =>
      Math.sin((i * Math.PI) / 2 + Math.PI / 4),
    );
    const reading = new Meter(48000, true, true).push(intersample)!;
    expect(reading.peak).toBeGreaterThan(reading.left + 2);
  });
  it("validates saved channels and protects the project language list", () => {
    const project = {
      version: 1,
      project: "demo",
      lines: [],
      audioTracks: [{ mix: channel(true) }],
    };
    expect(validateScript("demo", project)).toEqual(project);
    const settings = {
      width: 640,
      height: 360,
      fps: 25,
      exportFps: 25,
      fit: "contain",
      filter: "bilinear",
      retime: "sample",
      background: "#000000",
      guides: false,
      grid: false,
      quality: 1,
      sampleRate: 48000,
      channels: 2,
    };
    for (const languages of [[], ["en-US", "en-US"], ["../"]]) {
      expect(() =>
        validateScript("demo", { ...project, settings: { ...settings, languages } }),
      ).toThrow();
    }
    project.audioTracks[0].mix.bands[2].q = 0;
    expect(() => validateScript("demo", project)).toThrow();
  });
});
describe("localization and color", () => {
  it("keeps the last few words on a readable subtitle page", () => {
    const settings = { maxChars: 10, linesPerCue: 2 } as ProjectSettings;
    const parts = wrapCue({ text: "1234567890abcdefghijxy", lineId: "a", start: 0, end: 5 }, settings);
    expect(parts.map(p => p.text)).toEqual(["1234567890", "abcdefghij\nxy"]);
    expect(parts[0].end).toBe(parts[1].start);
    expect(parts[1].end).toBe(5);
  });
  it("uses complete sentences across two pages and preserves manual line breaks", () => {
    const settings = { maxChars: 42, linesPerCue: 2 } as ProjectSettings;
    const cue = { text: "Turn halfway around each time. The third dot points in the same direction as the first.",
      lineId: "a", start: 2, end: 8 };
    const parts = wrapCue(cue, settings);
    expect(parts.map(p => p.text.replace("\n", " "))).toEqual([
      "Turn halfway around each time.", "The third dot points in the same direction as the first.",
    ]);
    expect(parts[0].end).toBe(parts[1].start);
    expect(parts.at(-1)?.end).toBe(8);
    const manual = { ...cue, text: "Turn halfway\naround each time." };
    expect(wrapCue(manual, settings)).toEqual([manual]);
  });

  it("avoids new flashes and keeps number formatting intact at a sentence boundary", () => {
    const settings = { maxChars: 21, linesPerCue: 2 } as ProjectSettings;
    const cue = { text: "A full turn is 360.0 degrees. A right angle is 90.0 degrees.", lineId: "a", start: 0, end: 6 };
    const parts = wrapCue(cue, settings);
    expect(parts[0].text).toContain("360.0");
    expect(parts[1].text).toContain("90.0");
    for (const part of parts) {
      expect(part.end - part.start).toBeGreaterThanOrEqual(.8);
      for (const row of part.text.split("\n")) expect(Array.from(row).length).toBeLessThanOrEqual(21);
    }
  });

  it("balances the last row without changing timing or splitting Unicode code points", () => {
    const settings = { minChars: 3, maxChars: 5, linesPerCue: 1 } as ProjectSettings;
    const cue = { text: "🚀中法英俄德", lineId: "a", start: 2, end: 4 };
    const parts = wrapCue(cue, settings);
    expect(parts.map((p) => p.text)).toEqual(["🚀中法", "英俄德"]);
    expect(parts[0].end).toBe(parts[1].start);
    expect(parts[1].end).toBe(4);
  });
  it("checks cube dimensions and applies the LUT intensity", () => {
    const data = "LUT_3D_SIZE 2\n" + "1 0 0\n".repeat(8);
    const cube = parseCube(data);
    expect(cube.bytes.length).toBe(24);
    const lut = grade({ lutMix: 50 } as ProjectSettings, new Uint8Array(cube.bytes));
    expect([...lut.table.slice(0, 3)]).toEqual([128, 0, 0]);
    expect(() => parseCube(data + "1 0 0")).toThrow();
    expect(() => parseCube("LUT_3D_SIZE 1000")).toThrow();
  });
});
