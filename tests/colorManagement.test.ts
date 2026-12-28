import { expect, it } from "vitest";
import { changeBasis, defaultManagement, gamuts, isSrgbSdr, outputProfile, sourceProfile, workingProfile } from "../src/narration/colorSpaces";
import { advancedSettings } from "../server/audioSettings";
import { outputColor } from "../server/encoderArgs";

const file = "take-12345678-1234-1234-1234-123456789012.mp4";
const settings = { space: "adobe-rgb", management: defaultManagement } as const;

it("only treats standard sRGB samples as directly compatible with the browser canvas", () => {
  const profile = sourceProfile({}, { file, colorMatrix: "bt470bg" });
  expect(isSrgbSdr(profile)).toBe(true);
  expect(isSrgbSdr({ ...profile, sdrCurve: "rec709" })).toBe(false);
  expect(isSrgbSdr({ ...profile, space: "display-p3" })).toBe(false);
  expect(isSrgbSdr({ ...profile, range: "hlg" })).toBe(false);
  expect(isSrgbSdr(workingProfile(defaultManagement))).toBe(false);
});

it("resolves transfer independently from primaries and respects per-asset overrides", () => {
  expect(sourceProfile(settings,{file})).toEqual({space:"adobe-rgb",range:"sdr"});
  const asset = {file,primaries:"smpte432",transfer:"smpte2084"};
  expect(sourceProfile(settings,asset)).toEqual({space:"display-p3",range:"pq"});
  expect(sourceProfile(settings,{file,colorTags:"bt2020 / arib-std-b67 / bt2020nc"}))
    .toEqual({space:"rec2020",range:"hlg"});
  const management = advancedSettings.management.parse({
    ...defaultManagement, overrides:{[file]:{range:"hlg"}},
  });
  expect(sourceProfile({...settings,management},asset)).toEqual({space:"display-p3",range:"hlg"});
  expect(sourceProfile({...settings,management},{...asset,file:"other"})).toEqual({space:"display-p3",range:"pq"});
  expect(advancedSettings.management.parse(undefined)).toBeUndefined();
});

it("keeps a chosen gamut when toggling HDR and exports SDR by default", () => {
  const m = {...defaultManagement, gamut:"display-p3"} as const;
  expect(workingProfile(m)).toEqual({space:"display-p3",range:"pq"});
  expect(workingProfile({...m,hdr:false})).toEqual({space:"display-p3",range:"sdr"});
  expect(outputProfile(m)).toEqual({space:"srgb",range:"sdr"});
  expect(outputProfile({...m,output:"hlg"},"auto")).toEqual({space:"display-p3",range:"hlg"});
});

it("preserves neutral white and inverts working matrices without clipping", () => {
  for (const from of gamuts) for (const to of gamuts) {
    const a=changeBasis(from,to), b=changeBasis(to,from);
    for (let r=0;r<3;r++) {
      expect(a[r]+a[r+3]+a[r+6]).toBeCloseTo(1,6);
      for(let c=0;c<3;c++) {
        expect([0,1,2].reduce((v,k)=>v+a[3*k+r]*b[c*3+k],0)).toBeCloseTo(+(r===c),6);
      }
    }
  }
});

it("only converts the YUV matrix after the managed RGB output pass", () => {
  const pq = outputColor({codec:"hevc",managedOutput:{space:"display-p3",range:"pq"}});
  expect(pq.args).toContain("smpte432");
  expect(pq.args).toContain("smpte2084");
  expect(pq.filter).toContain("yuv444p16le");
  expect(pq.filter).not.toContain("lutrgb");
  const hlg = outputColor({codec:"prores",managedOutput:{space:"rec2020",range:"hlg"}});
  expect(hlg.args).toContain("arib-std-b67");
  expect(hlg.args).toContain("bt2020nc");
});
