import { tables as t } from "./tables";

export type IntraFormat = "dnxhr-lb" | "prores-proxy";

export const dnxBytes = 188416;
const zigzag = Array.from({ length: 64 }, (_, i) => i).sort((a, b) => {
  const i = (a % 8) + (a >> 3),
    j = (b % 8) + (b >> 3);
  return i - j || (i % 2 ? a - b : b - a);
});

export function codecTables(format: IntraFormat) {
  const data = new Uint32Array(2396);
  const scale = new Float32Array(data.buffer);
  const dnx = format === "dnxhr-lb";
  for (let i = 0; i < 64; i++) {
    const f = i >> 3;
    scale[i] = f === 0 ? Math.SQRT1_2 / 2 : 0.5 * Math.cos((Math.PI * f * (2 * (i % 8) + 1)) / 16);
    const n = (dnx ? zigzag : t.progressive_scan)[i];
    data[64 + n] = i;
    for (let c = 0; c < 2; c++) {
      const w = (c ? t.chroma_weight : t.luma_weight)[i];
      scale[128 + c * 64 + n] = dnx ? (i ? 32 / w : 1) : 16 / t.proxy[c * 64 + n];
    }
  }
  if (!dnx) {
    data.set([...t.dc_codebook, ...t.run_to_cb, ...t.level_to_cb], 256);
    return data;
  }
  t.dc_codes.forEach((code, i) => (data[256 + i] = code | (t.dc_bits[i] << 24)));
  t.run.forEach((run, i) => (data[268 + run] = t.run_codes[i] | (t.run_bits[i] << 24)));
  for (let i = 0; i < t.ac_codes.length; i++) {
    const level = t.ac_info[i * 2] >> 1;
    const flags = t.ac_info[i * 2 + 1];
    const run = flags >> 1;
    const code = t.ac_codes[i];
    const bits = t.ac_bits[i];
    if (!level) data[332] = code | (bits << 24);
    else if (!(flags & 1)) data[332 + level * 2 + run] = (code << 1) | ((bits + 1) << 24);
    else
      for (let high = 1; high < 16; high++) {
        const magnitude = level + high * 64;
        if (magnitude < 1024) data[332 + magnitude * 2 + run] = (code << 5) | high | ((bits + 5) << 24);
      }
  }
  if (data.slice(334, 2380).includes(0)) throw Error("Incomplete VC-3 tables");
  data.set([1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 22, 32, 48, 96, 1024], 2380);
  return data;
}

// Only compressed packets are CPU-visible. Supply the fixed progressive picture headers.
export function packet(buffer: ArrayBuffer, format: IntraFormat) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  if (format === "dnxhr-lb") {
    if (view.getUint32(dnxBytes - 4) !== 0x600dc0de) throw Error("Invalid VC-3 packet size");
    view.setUint16(2, 640);
    bytes.set([3, 1, 128, 160], 4);
    view.setUint16(24, 1080);
    view.setUint16(26, 1920);
    view.setUint16(29, 1080);
    bytes.set([0x38, 0x88], 33);
    view.setUint32(40, 1274);
    bytes[44] = 128;
    bytes[95] = 1;
    bytes[359] = 2;
    view.setUint16(362, 276);
    view.setUint16(364, 68);
    bytes[367] = 16;
    return bytes;
  }
  const length = view.getUint32(0);
  if (length > buffer.byteLength || length < 4244) throw Error("Invalid ProRes packet size");
  bytes.set([105, 99, 112, 102, 0, 148, 0, 0, 83, 67, 78, 84], 4);
  view.setUint16(16, 1920);
  view.setUint16(18, 1080);
  bytes.set([128, 0, 1, 1, 1, 0, 0, 3], 20);
  bytes.set(t.proxy, 28);
  bytes[156] = 64;
  view.setUint32(157, length - 156);
  view.setUint16(161, 2040);
  bytes[163] = 32;
  return bytes.subarray(0, length);
}
