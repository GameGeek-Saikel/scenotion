// Silent, progressive QuickTime track. Every sample is an independent 4:2:2 picture.
type Format = "dnxhr-lb" | "prores-proxy";
const words = (...values: number[]) => {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => bytes.writeUInt32BE(value >>> 0, 4 * i));
  return bytes;
};
const atom = (type: string, ...parts: Buffer[]) =>
  Buffer.concat([words(8 + parts.reduce((n, p) => n + p.length, 0)), Buffer.from(type, "ascii"), ...parts]);
const matrix = words(65536, 0, 0, 0, 65536, 0, 0, 0, 1 << 30);
const ftyp = atom("ftyp", Buffer.from("qt  "), words(0), Buffer.from("qt  "));

export function unpackIntra(data: Buffer, format: Format) {
  if (data.length < 12) throw Error("Incomplete intra frame");
  const n = data.readUInt32BE(0);
  const coded = data.subarray(4, 4 + n);
  const avc = data.subarray(4 + n);
  if (avc.length < 5 || avc[0] || avc[1] || !(avc[2] === 1 || (avc[2] === 0 && avc[3] === 1)))
    throw Error("Missing AVC picture");
  if (format === "dnxhr-lb") {
    if (n !== 188416 || coded.readUInt32BE(40) !== 1274 || coded.readUInt32BE(n - 4) !== 0x600dc0de)
      throw Error("Invalid DNxHR LB picture");
  } else if (n < 4244 || n > 524288 || coded.readUInt32BE(0) !== n || coded.toString("ascii", 4, 8) !== "icpf")
    throw Error("Invalid ProRes Proxy picture");
  return { coded, avc };
}

export function intraMov(format: Format, fps: number, pictures: Buffer[]) {
  const scale = Math.round(fps * 1000);
  const duration = pictures.length * 1000;
  const mvhd = atom(
    "mvhd",
    words(0, 0, 0, scale, duration, 65536, 0x01000000, 0, 0),
    matrix,
    Buffer.alloc(24),
    words(2),
  );
  const tkhd = atom("tkhd", words(7, 0, 0, 1, 0, duration, 0, 0, 0, 0), matrix, words(1920 << 16, 1080 << 16));
  const mdhd = atom("mdhd", words(0, 0, 0, scale, duration, 0));
  const hdlr = atom("hdlr", words(0), Buffer.from("mhlrvide"), Buffer.alloc(13));
  const vmhd = atom("vmhd", words(1, 0, 0));
  const dinf = atom("dinf", atom("dref", words(0, 1), atom("url ", words(1))));
  const entry = Buffer.alloc(78);
  entry.writeUInt16BE(1, 6);
  entry.write("SCNT", 12);
  entry.writeUInt16BE(1920, 24);
  entry.writeUInt16BE(1080, 26);
  entry.writeUInt32BE(72 << 16, 28);
  entry.writeUInt32BE(72 << 16, 32);
  entry.writeUInt16BE(1, 40);
  const name = format === "dnxhr-lb" ? "DNxHR LB" : "ProRes 422 Proxy";
  entry[42] = name.length;
  entry.write(name, 43);
  entry.writeUInt16BE(24, 74);
  entry.writeUInt16BE(65535, 76);
  const colr = atom("colr", Buffer.from("nclc"), Buffer.from([0, 1, 0, 1, 0, 1]));
  const stsd = atom("stsd", words(0, 1), atom(format === "dnxhr-lb" ? "AVdh" : "apco", entry, colr));
  const count = pictures.length;
  const stbl = atom(
    "stbl",
    stsd,
    atom("stts", words(0, 1, count, 1000)),
    atom("stsc", words(0, 1, 1, count, 1)),
    atom("stsz", words(0, 0, count, ...pictures.map((p) => p.length))),
    atom("stco", words(0, 1, ftyp.length + 8)),
  );
  const mdia = atom("mdia", mdhd, hdlr, atom("minf", vmhd, dinf, stbl));
  const moov = atom("moov", mvhd, atom("trak", tkhd, mdia));
  return Buffer.concat([ftyp, atom("mdat", ...pictures), moov]);
}
