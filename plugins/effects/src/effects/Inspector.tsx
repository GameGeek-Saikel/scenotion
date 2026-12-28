/** @jsxImportSource preact */
import { useApplication } from "@scenotion/ui";
import { Globe2, Languages, RotateCcw, Trash2 } from "lucide-preact";
import { languageName } from "../../../../src/narration/model";
import { audioCode } from "../../../../src/narration/lanes";
import { mediaKind, type TransitionSpec } from "../../../../src/narration/transitions";
import { locale } from "../../../../editor/narration/studio";
import { timecode } from "../../../../editor/workspace/shared";
import { t } from "../../../../editor/i18n/messages";
import { runtime } from "../../../../editor/plugins/state";
import { blocked, canLocalize, change, focused, remove } from "./actions";

function Numeric({ value, min, max, step, update, label }: {
  value: number; min: number; max: number; step: number; update(value: number): void; label: string;
}) {
  return <input type="number" aria-label={label} min={min} max={max} step={step}
    value={Number(value.toFixed(4))}
    onChange={e => {
      const n = e.currentTarget.valueAsNumber;
      if (Number.isFinite(n) && n >= min && n <= max && n !== value) update(n);
      else e.currentTarget.value = String(value);
    }}
    onKeyDown={e => {
      if (e.key === "Escape") e.currentTarget.value = String(value);
      if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
    }} />;
}

export function Inspector() {
  const { player } = useApplication();
  const point = focused.value;
  if (!point) return <div class="detail"><small>{t("fxHint")}</small></div>;
  const { spec, active, localized, entry, lane, kind } = point;
  const fps = player.status.fps;
  const options = [...runtime.transitions.values()].filter(p => p.kind === mediaKind(point));
  const preset = options.find(p => p.id === spec?.preset);
  const patch = (update: Partial<TransitionSpec>) => spec && change(point, { ...spec, ...update });
  const duration = active ? active.end - active.start : 0;
  const language = languageName(locale.value);
  return <div class="detail fx-detail" inert={blocked(point)}>
    <div class="fx-summary">
      <strong>{kind === "video" ? "V" + (lane + 1) : audioCode(lane)}</strong>
      <button onClick={() => {
        player.togglePlayback(false);
        player.requestSeek(Math.round(point.cut * fps));
      }}>{timecode(Math.round(point.cut * fps), fps)}</button>
      <span class="grow" />
      {spec && <button class="icon danger" title={t("fxRemove")} aria-label={t("fxRemove")} onClick={remove}><Trash2 /></button>}
    </div>
    {canLocalize() && <div class="fx-scope">
      {localized ? <Languages /> : <Globe2 />}
      <span>{localized ? language : t("fxShared")}</span>
      {localized
        ? <button title={t("fxRestore")} onClick={() => change(point, "inherit", true)}><RotateCcw />{t("fxFollow")}</button>
        : spec && <button onClick={() => change(point, spec, true)}>{t("fxOverride")} · {language}</button>}
    </div>}
    <label><span>{t("fxPreset")}</span>
      <select aria-label={t("fxPreset")} value={spec?.preset ?? ""} onChange={e => {
        const p = options.find(p => p.id === e.currentTarget.value);
        if (p) change(point, { preset: p.id, duration: spec?.duration ?? p.duration });
      }}>
        {!preset && <option disabled value={spec?.preset ?? ""}>{spec?.preset ?? t("fxHardCut")}</option>}
        {options.map(p => <option key={p.id} value={p.id}>{t(p.title)}</option>)}
      </select>
    </label>
    {spec && <>
      <label><span>{t("fxDuration")}</span>
        <Numeric label={t("fxDuration")} min={0.01} max={60} step={0.01} value={spec.duration}
          update={duration => patch({ duration })} />
      </label>
      {duration && duration + 1e-6 < spec.duration
        ? <small>{t("fxLimited")} · {Number(duration.toFixed(3))} s</small> : null}
      {preset?.kind === "video" && <>
        <label><span>{t("fxEase")}</span>
          <select value={spec.ease ?? "linear"} onChange={e => patch({ ease: e.currentTarget.value as TransitionSpec["ease"] })}>
            <option value="linear">{t("linear")}</option>
            <option value="smooth">{t("smooth")}</option>
            <option value="in">{t("fxIn")}</option>
            <option value="out">{t("fxOut")}</option>
          </select>
        </label>
        {Object.entries(preset.fields ?? {}).map(([key, field]) => {
          const update = (n: number) => patch({ params: { ...spec.params, [key]: n } });
          const value = spec.params?.[key] ?? field.initial;
          return <label key={key}><span>{t(field.label)}</span>
            {field.options
              ? <select value={value} onChange={e => update(Number(e.currentTarget.value))}>
                  {field.options.map((label, i) => <option key={i} value={i}>{t(label)}</option>)}
                </select>
              : <Numeric {...field} label={t(field.label)} value={value} update={update} />}
          </label>;
        })}
      </>}
      {active?.audio && <small>{t(active.audio.overlap ? "fxOverlap" : "fxSeparate")}</small>}
      {preset && <button class="fx-reset" onClick={() => change(point, { preset: preset.id, duration: preset.duration })}>
        <RotateCcw />{t("fxReset")}
      </button>}
    </>}
    {localized && !spec && entry?.shared && <small>{t("fxHardCutHint")}</small>}
  </div>;
}
