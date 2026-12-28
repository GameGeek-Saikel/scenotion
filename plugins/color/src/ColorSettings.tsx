/** @jsxImportSource preact */
import { defaultManagement, gamuts, ranges, sourceProfile, type Management, type Profile, inputSpaces, outputSpaces, spaceNames } from "../../../src/narration/colorSpaces";
import { Palette, Upload } from "lucide-preact";
import type { ColorSettingsProps } from "../../../src/plugins/sdk";
import { runtime } from "../../../editor/plugins/state";

export async function uploadCube(file: File) {
  const { BASE, readJson } = await import("../../../editor/narration/api");
  const { id } = await readJson<{ id: string }>(
    await fetch(BASE + "/lut?project=" + encodeURIComponent(runtime.project!), {
      method: "POST", body: file,
    }),
  );
  return { cube: id, name: file.name.slice(0, 160) };
}

export default function ColorSettings({
  sources, draft, patch, select, numeric, uploading, setUploading, report, t,
}: ColorSettingsProps) {
  const m = draft.management ?? defaultManagement;
  const curves = ["SDR", "PQ (ST 2084)", "HLG"];
  const update = (change: Partial<Management>) => patch({ management: { ...m, ...change } });
  function field<const T extends string>(label: string, value: T, values: readonly T[], labels: string[], change: (v: T) => void) {
    return <label>{label}<select value={value} onChange={e => change(e.currentTarget.value as T)}>
      {values.map((id, i) => <option key={id} value={id}>{labels[i]}</option>)}
    </select></label>;
  }
  async function upload(file: File) {
    setUploading(true);
    report("");
    try {
      const { cube, name } = await uploadCube(file);
      patch({ lut: "custom", cube, cubeName: name });
    } catch {
      report(t("ps_badLut"));
    } finally {
      setUploading(false);
    }
  }
  return (
    <section>
      <h3>
        <Palette />
        {t("ps_color")}
      </h3>
      {field(t("ps_gamut"), m.gamut, gamuts, gamuts.map(id => spaceNames[id]), gamut => update({ gamut }))}
      {field(t("ps_hdrMode"), m.hdr ? "hdr" : "sdr", ["sdr", "hdr"], ["SDR", "HDR"],
          id => update({ hdr: id === "hdr", output: id === "hdr" ? m.output : "sdr" }))}
      {field(t("ps_defaultSpace"), draft.space ?? "srgb", inputSpaces, inputSpaces.map(id => spaceNames[id]),
          space => patch({ space }))}
      {field(t("ps_defaultRange"), m.input, ranges, curves, input => update({ input }))}
      {select("outputSpace", [...outputSpaces], outputSpaces.map(id =>
        id === "auto" ? t("ps_autoOutput") : id === "adobe-rgb" ? t("ps_adobeOutput") : spaceNames[id]))}
      {m.hdr && field(t("ps_outputRange"), m.output, ranges, curves, output => update({ output }))}
      <p>{t("ps_wideNote")}</p>
      {!!sources?.some(s => !s.audioOnly) && <details>
        <summary>{t("ps_sourceColors")}</summary>
        {sources.filter(s => !s.audioOnly).map(asset => {
          const current = m.overrides?.[asset.file] ?? {};
          const detected = sourceProfile({ ...draft, management: { ...m, overrides: undefined } }, asset);
          const set = (change: Partial<Profile>) => {
            const overrides = { ...m.overrides };
            const next = { ...current, ...change };
            if (next.range || next.space) overrides[asset.file] = next;
            else delete overrides[asset.file];
            update({ overrides });
          };
          return <div key={asset.file}>
            <p>{asset.name || asset.file} · {asset.colorTags || t("ps_unspecified")}</p>
            {field(t("ps_space"), current.space ?? "auto", ["auto", ...inputSpaces],
                [t("ps_detectColor") + " · " + spaceNames[detected.space], ...inputSpaces.map(id => spaceNames[id])],
                id => set({ space: id === "auto" ? undefined : id }))}
            {field(t("ps_sourceTransfer"), current.range ?? "auto", ["auto", ...ranges],
                [t("ps_detectColor") + " · " + detected.range.toUpperCase(), ...curves],
                id => set({ range: id === "auto" ? undefined : id }))}
          </div>;
        })}
      </details>}
      {select(
        "lut",
        ["none", "contrast", "warm", "mono", ...(draft.cube ? ["custom"] : [])],
        [
          t("ps_off"),
          t("ps_contrast"),
          t("ps_warm"),
          t("ps_bw"),
          draft.cubeName ?? "LUT",
        ],
      )}
      {numeric("lutMix", 0, 100)}
      <label class="ps-upload" data-tip={t("ps_managedLut")}>
        {t("ps_importLut")}
        <span class="button" aria-busy={uploading}>
          <Upload />
          <span>{uploading ? t("importing") : draft.cubeName || t("ps_chooseLut")}</span>
          <input type="file" aria-label={t("ps_importLut")} accept=".cube" disabled={uploading}
            onChange={e => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) void upload(file);
            }} />
        </span>
      </label>
    </section>
  );
}
