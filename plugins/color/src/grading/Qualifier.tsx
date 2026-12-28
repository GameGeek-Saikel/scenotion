/** @jsxImportSource preact */
import { useState } from "preact/hooks";
import { Contrast, Minus, Pipette, Plus, RotateCcw, Scan, SlidersHorizontal, X } from "lucide-preact";
import { maxSamples, sampleCenter, type KeySample, type Qualifier, type Triple } from "../../../../src/narration/grading";
import { t } from "../../../../editor/i18n/messages";
import { clamp, drag, Icon, NumberBox, Slider, type Change } from "./controls";
import type { LocalProps } from "./Secondary";

const dimensions = ["hue", "saturation", "lightness"] as const;
type Axis = typeof dimensions[number];
const wrap = (h: number) => (h % 360 + 360) % 360;
const rounded = (n: number) => Math.round(n * 10) / 10;

function KeyRange({ sample, axis, softness, change }: {
  sample: KeySample; axis: Axis; softness: number; change: Change<Partial<KeySample>>;
}) {
  const center = sampleCenter(sample);
  const i = dimensions.indexOf(axis);
  const circular = i === 0;
  const limit = circular ? 360 : 100;
  const mid = center[i];
  const gray = !sample.center && center[1] < 5;
  const radius = circular && gray ? 180 : sample[axis];
  const lo = circular ? mid - radius : Math.max(0, mid - radius);
  const hi = circular ? mid + radius : Math.min(100, mid + radius);
  const edge = Math.max(.05, radius * softness / 100);
  const label = t("cg_" + axis);
  function set(centerValue: number, width: number, preview?: boolean) {
    const next: Triple = [...center];
    next[i] = circular ? wrap(centerValue) : clamp(centerValue, 0, 100);
    change({ center: next, ...(gray ? { hue: 180 } : {}), [axis]: clamp(width, 0, limit / 2) }, preview);
  }
  function resize(low: number, high: number, preview?: boolean) {
    set((low + high) / 2, (high - low) / 2, preview);
  }
  function edit(which: "lo" | "hi", value: number, preview?: boolean) {
    if (circular) set(which === "lo" ? value : mid, which === "hi" ? value : radius, preview);
    else if (which === "lo") resize(Math.min(value, hi), hi, preview);
    else resize(lo, Math.max(value, lo), preview);
  }
  const pct = (x: number) => (circular ? wrap(x) : x) / limit * 100 + "%";
  return <div class="cg-key-range" data-axis={axis}>
    <div class="cg-row">
      <strong>{label}</strong><span class="grow" />
      {(["lo", "hi"] as const).map(which => {
        const first = which === "lo";
        const title = t(circular ? first ? "cgCenter" : "cgRadius" : first ? "cgLow" : "cgHigh");
        return <label title={title}>{title}<NumberBox label={label + " " + title} name={"key-" + axis + "-" + which}
          min={0} max={circular ? first ? 360 : 180 : 100} step={.1}
          value={circular ? first ? mid : radius : first ? lo : hi}
          change={(n, preview) => edit(which, n, preview)} /></label>;
      })}
    </div>
    <div class="cg-ramp" title={t("cgBandHint")} style={{ "--h": center[0] + "deg" }}
      onPointerDown={e => {
        const rect = e.currentTarget.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width * limit;
        const distance = (a: number, b: number) => circular ? Math.abs(wrap(a - b + 180) - 180) : Math.abs(a - b);
        const d1 = distance(x, lo), d2 = distance(x, hi);
        const edge = Math.min(d1, d2) < limit * 9 / rect.width;
        const move = !edge && (circular ? distance(x, mid) < radius : x >= lo && x <= hi);
        drag(e, (p, preview) => {
          const dx = (p.clientX - e.clientX) / rect.width * limit * (p.shiftKey ? .2 : 1);
          const at = x + dx;
          if (move) {
            if (circular) set(rounded(mid + dx), radius, preview);
            else {
              const delta = clamp(rounded(dx), -lo, 100 - hi);
              resize(lo + delta, hi + delta, preview);
            }
          } else if (circular) set(mid, rounded(distance(mid, at)), preview);
          else edit(d1 <= d2 ? "lo" : "hi", clamp(rounded(at), 0, 100), preview);
        }, !move);
      }}>
      {(circular ? [-360, 0, 360] : [0]).map(shift =>
        <span style={{
          "--start": (lo + shift) / limit * 100 + "%", "--end": (hi + shift) / limit * 100 + "%",
          "--soft": edge / limit * 100 + "%",
        }} />)}
      <i style={{ left: pct(lo) }} /><b style={{ left: pct(mid) }} /><i style={{ left: pct(hi) }} />
    </div>
  </div>;
}

export function QualifierControls({ node, patch, picking, pick, matte, showMatte }: LocalProps) {
  const [selected, select] = useState(0);
  const [refine, refineOnly] = useState(false);
  const q = node.qualifier;
  const extras = q?.samples ?? [];
  const index = Math.min(selected, extras.length);
  const sample = index ? extras[index - 1] : q;
  const full = extras.length >= maxSamples - 1;
  function take(mode: "key" | "add" | "subtract") {
    if (picking?.mode === mode) return pick();
    pick({ mode, accept(color, event) {
      const method = q && event.altKey ? "subtract" : q && event.shiftKey ? "add" : mode;
      if (method === "key" || !q) {
        select(0);
        patch({ qualifier: { color, hue: 20, saturation: 35, lightness: 25, softness: 30 } });
      } else if (!full) {
        const next = method === "subtract"
          ? { color, hue: 12, saturation: 20, lightness: 15, subtract: true }
          : { color, hue: 20, saturation: 35, lightness: 25 };
        patch({ qualifier: { ...q, samples: [...extras, next] } });
        select(extras.length + 1);
      }
    } });
  }
  function update(part: Partial<Qualifier>, preview?: boolean) {
    if (q) patch({ qualifier: { ...q, ...part } }, preview);
  }
  const change: Change<Partial<KeySample>> = (v, preview) => {
    if (!index) update(v, preview);
    else update({ samples: extras.map((s, i) => i === index - 1 ? { ...s, ...v } : s) }, preview);
  };
  return <div class="cg-key" data-refine={refine}>
    <div class="cg-row">
      <button name="picker" aria-pressed={picking?.mode === "key"} title={t("cgPick")} onClick={() => take("key")}>
        <Pipette /><span>{t("cgPick")}</span>
      </button>
      <Icon name="pickAdd" label={t("cgAddSample")} active={picking?.mode === "add"} disabled={!q || full}
        onClick={() => take("add")}><Plus /></Icon>
      <Icon name="pickSubtract" label={t("cgSubtractSample")} active={picking?.mode === "subtract"} disabled={!q || full}
        onClick={() => take("subtract")}><Minus /></Icon>
      <span class="grow" />
      <Icon name="refine" label={t("cgRefine")} active={refine} disabled={!q} onClick={() => refineOnly(!refine)}><SlidersHorizontal /></Icon>
      <Icon name="invertKey" label={t("cgInvert")} disabled={!q} active={!!q?.invert}
        onClick={() => update({ invert: !q?.invert })}><Contrast /></Icon>
      <Icon name="showKey" label={t("cgMatte")} disabled={!q && !node.window} active={matte}
        onClick={() => showMatte(!matte)}><Scan /></Icon>
      <Icon name="resetKey" label={t("cgReset")} disabled={!q}
        onClick={() => { select(0); refineOnly(false); patch({ qualifier: undefined }); }}><RotateCcw /></Icon>
    </div>
    {!q || !sample ? <p>{t("cgKeyHint")}</p> : <div class="cg-key-body">
      <div class="cg-ranges">
        <div class="cg-row cg-samples">
          {[q, ...extras].map((s, i) => {
            const label = t(!i ? "cgPick" : "subtract" in s && s.subtract ? "cgSubtractSample" : "cgAddSample");
            return <button name={"sample-" + i} aria-pressed={i === index} title={label + " " + (i + 1)}
              style={{ "--sample": "rgb(" + s.color.map(n => Math.round(n * 255)).join(" ") + ")" }}
              onClick={() => select(i)}>{!i ? "1" : "subtract" in s && s.subtract ? "−" : "+"}</button>;
          })}
          <span class="grow" />
          <Icon name="removeSample" label={t("cgRemoveSample")} disabled={!index} onClick={() => {
            update({ samples: extras.filter((_, j) => j !== index - 1) });
            select(index - 1);
          }}><X /></Icon>
        </div>
        {dimensions.map(axis => <KeyRange axis={axis} sample={sample} softness={q.softness} change={change} />)}
        <Slider name="key-softness" label={t("cg_softness")} min={0} max={100} value={q.softness}
          change={(softness, p) => update({ softness }, p)} />
      </div>
      <div class="cg-refine">
        <div class="cg-row"><strong>{t("cgRefine")}</strong><span class="grow" />
          <Icon name="resetRefine" label={t("cgReset")} onClick={() =>
            update({ denoise: 0, black: 0, white: 0, blur: 0 })}><RotateCcw /></Icon>
        </div>
        {(["denoise", "black", "white", "blur"] as const).map(k => <Slider name={"key-" + k}
          label={t("cg_" + k)} min={0} max={k === "blur" ? 12 : k === "denoise" ? 100 : 49}
          step={k === "blur" ? .1 : 1} value={q[k] ?? 0} change={(v, preview) => update({ [k]: v }, preview)} />)}
      </div>
    </div>}
  </div>;
}
