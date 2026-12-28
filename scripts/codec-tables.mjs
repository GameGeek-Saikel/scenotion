// Regenerate the standard VLC, scan and quantization tables from an extracted FFmpeg 8.0 source tree.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
const read = (file) => readFileSync(join(process.argv[2], "libavcodec", file + ".c"), "utf8").replaceAll("\r\n", "\n");
const source = read("dnxhddata") + read("proresdata");
const numbers = (input) =>
  input
    .replace(/\/\/[^\n]*/g, "")
    .match(/0x[\da-f]+|\d+/gi)
    .map(Number);
function table(name, count) {
  const data = numbers(
    source
      .split(" " + name + "[")[1]
      .split("{")[1]
      .split("}")[0],
  );
  assert.equal(data.length, count);
  return data;
}
const data = {};
for (const [name, count] of Object.entries({
  luma_weight: 64,
  chroma_weight: 64,
  dc_codes: 12,
  dc_bits: 12,
  ac_codes: 257,
  ac_bits: 257,
  ac_info: 514,
  run_codes: 62,
  run_bits: 62,
  run: 62,
}))
  data[name] = table("dnxhd_1237_" + name, count);
for (const [name, count] of Object.entries({ progressive_scan: 64, dc_codebook: 7, run_to_cb: 16, level_to_cb: 10 }))
  data[name] = table("ff_prores_" + name, count);
data.proxy = numbers(read("proresenc_kostya").split("{ // proxy\n")[1].split("{ // LT")[0]);
assert.equal(data.proxy.length, 128);
writeFileSync(
  "editor/narration/intra/tables.ts",
  `// SPDX-License-Identifier: LGPL-2.1-or-later
// Extracted and reformatted from FFmpeg 8.0 by scripts/codec-tables.mjs.
// dnxhddata.c © 2007 SmartJog S.A., Baptiste Coudurier
// proresdata.c © 2010–2011 Maxim Poliakovski
// proresenc_kostya.c © 2011 Anatoliy Wasserman, 2012 Konstantin Shishkov
// See COPYING.LGPLv2.1. No warranty.
export const tables = {
` +
    Object.entries(data)
      .map(
        ([name, items]) =>
          "  " + name + ": [\n" + items.join(",").replace(/(?:\d+,){1,16}|\d+$/g, (s) => "    " + s + "\n") + "  ],",
      )
      .join("\n") +
    "\n};\n",
);
