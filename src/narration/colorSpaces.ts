export const inputSpaces = ["srgb", "rec709", "linear", "display-p3", "dci-p3", "adobe-rgb", "rec2020"] as const;
export const outputSpaces = ["auto", "srgb", "rec709", "rec2020", "display-p3", "dci-p3", "adobe-rgb"] as const;
export const spaceNames = {
  srgb: "sRGB",
  rec709: "Rec. 709",
  linear: "Linear RGB",
  rec2020: "Rec. 2020",
  "display-p3": "Display P3",
  "dci-p3": "DCI-P3",
  "adobe-rgb": "Adobe RGB (1998)",
};

// Column-major linear RGB to linear sRGB. DCI white is Bradford-adapted to D65.
export const matrices = {
  "display-p3": [1.22494018,-0.04205695,-0.01963755, -0.22494018,1.04205695,-0.07863605, 0,0,1.0982736],
  "dci-p3": [1.15751641,-0.04150007,-0.01805004, -0.15496238,1.04556792,-0.07857827, -0.00255403,-0.00406785,1.09662831],
  "adobe-rgb": [1.39835574,0,0, -0.39835574,1,-0.04292899, 0,0,1.04292899],
  rec2020: [1.660491,-0.12455047,-0.01815076, -0.58764114,1.1328999,-0.1005789, -0.07284986,-0.00834942,1.11872966],
};

export const gamuts = ["rec2020", "display-p3", "dci-p3", "adobe-rgb", "srgb"] as const;
export const ranges = ["sdr", "pq", "hlg"] as const;
export type Space = typeof inputSpaces[number];
export type Range = typeof ranges[number];
export type Profile = { space: Space; range: Range; sdrCurve?: Space };
export function isSrgbSdr(profile: Profile) {
  return profile.space === "srgb" && profile.range === "sdr" &&
    (profile.sdrCurve ?? profile.space) === "srgb";
}

export type Management = {
  gamut: typeof gamuts[number];
  hdr: boolean;
  input: Range;
  output: Range;
  overrides?: Record<string, Partial<Profile>>;
};
export const defaultManagement: Management = { gamut: "rec2020", hdr: true, input: "sdr", output: "sdr" };

export function sourceProfile(settings: { space?: Space; management?: Management }, asset?: {
  file: string; colorTags?: string; primaries?: string; transfer?: string; colorMatrix?: string;
}): Profile {
  const override = asset && settings.management?.overrides?.[asset.file];
  const tags = asset?.colorTags?.split(" / ") ?? [];
  const structured = asset?.transfer || asset?.colorMatrix || asset?.primaries;
  const primary = asset?.primaries ?? (structured ? undefined :
    tags.find(tag => ["bt2020", "smpte431", "smpte432", "bt709"].includes(tag)));
  const transfer = asset?.transfer ?? tags.find(tag =>
    ["smpte2084","arib-std-b67","iec61966-2-1","linear","bt2020-10","bt2020-12","smpte428"].includes(tag)) ??
    (tags[1] === "bt709" ? "bt709" : undefined);
  const space = primary === "bt2020" ? "rec2020" : primary === "smpte431" ? "dci-p3"
    : primary === "smpte432" ? "display-p3" : transfer === "linear" ? "linear"
    : transfer === "iec61966-2-1" ? "srgb" : primary === "bt709" || transfer === "bt709" ? "rec709"
    : settings.space ?? "srgb";
  const range = transfer === "smpte2084" ? "pq" : transfer === "arib-std-b67" ? "hlg"
    : transfer && transfer !== "unknown" && transfer !== "unspecified" ? "sdr" : settings.management?.input ?? "sdr";
  const result: Profile = { space: override?.space ?? space, range: override?.range ?? range };
  // Some P3 masters use a broadcast transfer instead of the Display P3 curve.
  if (result.range === "sdr" && !override?.space && !override?.range) {
    const curve = transfer === "bt709" || transfer?.startsWith("bt2020-") ? "rec709"
      : transfer === "linear" ? "linear" : transfer === "iec61966-2-1" ? "srgb"
      : transfer === "smpte428" ? "dci-p3" : undefined;
    if (curve && curve !== result.space) result.sdrCurve = curve;
  }
  return result;
}

export function workingProfile(m: Management): Profile {
  return { space: m.gamut, range: m.hdr ? "pq" : "sdr" };
}

export function outputProfile(m: Management, space?: typeof outputSpaces[number]): Profile {
  return { space: !space || space === "auto" ? (m.output === "sdr" ? "srgb" : m.gamut) : space, range: m.output };
}

// Column-major change of basis via linear sRGB. No clipping between the two matrices.
export function changeBasis(from: Space, to: Space) {
  const basis = (id: Space) => id === "srgb" || id === "linear" || id === "rec709"
    ? [1,0,0,0,1,0,0,0,1] : matrices[id];
  const a = basis(from), [x,y,z,u,v,w,p,q,r] = basis(to);
  const inv = [v*r-w*q,z*q-y*r,y*w-z*v,w*p-u*r,x*r-z*p,z*u-x*w,u*q-v*p,y*p-x*q,x*v-y*u];
  const det = x*inv[0]+y*inv[3]+z*inv[6];
  return a.map((_, i) => {
    const row = i%3, col = i-row;
    return (inv[row]*a[col]+inv[row+3]*a[col+1]+inv[row+6]*a[col+2])/det;
  });
}

export function lumaWeights(space: Space) {
  const m = changeBasis(space, "srgb");
  return [0,3,6].map(i => .212639*m[i]+.715169*m[i+1]+.072192*m[i+2]);
}
