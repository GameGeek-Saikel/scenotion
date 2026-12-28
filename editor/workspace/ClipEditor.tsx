/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { useApplication, useCurrentFrame, usePreviewSettings } from "@scenotion/ui";
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Diamond,
  RotateCcw,
  Trash2,
} from "lucide-preact";
import {
  clipDuration,
  limits,
  minLength,
  transformAt,
  type VideoClip,
  type Parameter,
  type Keyframe,
  type Original,
} from "../../src/narration/video";
import { t } from "../i18n/messages";
import { motionFields } from "../../src/narration/motionFields";
import { motionSample } from "../../src/narration/sample";
import { measure } from "../narration/sources";
import { current, action, edit, error, locale, state, transcribeOriginal } from "../narration/studio";
import { runtime } from "../plugins/state";
import { videoLanguages } from "../../src/narration/model";
import { toFrame } from "../../src/narration/frames";
import { clipClock, keyFrame, replaceCurve } from "./curveEdit";
import { streamName } from "./Audio";
import { useSequence, sourceName } from "./sequence";
import { locked, openPanel, selectedAudio, selectedVideo, time } from "./shared";

const groups: [string, Parameter[]][] = [
  ["transform", ["x", "y", "zoom", "rotate", "width", "height", "skewX", "skewY", "opacity"]],
  ["crop", ["cropLeft", "cropTop", "cropRight", "cropBottom"]],
  ["perspective", ["tlX", "tlY", "trX", "trY", "blX", "blY", "brX", "brY"]],
];
const effectGroups: [string, Parameter[]][] = [
  [
    "filters",
    ["brightness", "contrast", "saturation", "hue", "blur", "grayscale", "sepia", "invert"],
  ],
];

function MotionControls({ clip, update }: { clip: VideoClip; update: (clip: VideoClip) => void }) {
  const { player } = useApplication();
  const fields = motionFields(clip.source, state.value?.script);
  if (!fields) return null;
  const { variables } = motionSample(clip.source, clip.in, clip.variables);
  function change(name: string, value: number | string) {
    const tag = locale.peek(), settings = state.peek()?.script.settings;
    if (settings && runtime.providers.video && fields?.[name]?.type === "text" &&
        tag !== (settings.sourceLanguage ?? videoLanguages(settings)[0])) {
      return void action(() => edit(script => {
        const region = (script.settings!.regions ??= {})[tag] ??= {};
        const text = (region.variables ??= {})[clip.id] ??= {};
        text[name] = String(value);
      }));
    }
    update({ ...clip, variables: { ...clip.variables, [name]: value } });
  }
  return (
    <details open class="motion-fields">
      <summary>
        {sourceName(clip)} · {t("motionParameters")}
      </summary>
      <div class="narration-fields">
        {Object.entries(fields).map(([name, field]) => {
          const value = variables[name] ?? field.initial;
          const separator = name.indexOf("_");
          const label = separator > 0 ? name.slice(separator + 1) + " · " + t("motion_" + name.slice(0, separator)) : t(name);
          return (
            <label key={name}>
              {label}
              {field.type === "number" ? (
                <Numeric
                  name={name}
                  label={label}
                  min={field.min}
                  max={field.max}
                  value={Number(value)}
                  step={field.step ?? 1}
                  change={(next) => change(name, next)}
                />
              ) : (
                <input
                  name={name}
                  {...(field.type === "color" ? { type: "color" as const } : { type: "text" as const, maxLength: field.maxLength ?? 48 })}
                  disabled={locked()}
                  value={String(value)}
                  onFocus={() => player.togglePlayback(false)}
                  onChange={(e) => change(name, e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") e.currentTarget.value = String(value);
                    if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
                  }}
                />
              )}
            </label>
          );
        })}
      </div>
      <button
        disabled={locked() || !clip.variables}
        onClick={() => update({ ...clip, variables: undefined })}
      >
        <RotateCcw />
        {t("resetMotion")}
      </button>
    </details>
  );
}

export function Numeric({
  name,
  label,
  value,
  min,
  max,
  change,
  preview,
  step = 0.01,
  disabled = false,
}: {
  name: string;
  label?: string;
  value: number;
  min: number;
  max: number;
  change: (n: number) => void;
  preview?: (n?: number) => void;
  step?: number;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const { player } = useApplication();
  return (
    <input
      type="number"
      name={name}
      aria-label={label ?? t(name === "zoom" ? "scaleAll" : name)}
      step={step}
      min={min}
      max={max}
      disabled={disabled || locked()}
      value={draft ?? Number(value.toFixed(4))}
      onFocus={() => player.togglePlayback(false)}
      onInput={(e) => {
        setDraft(e.currentTarget.value);
        const n = e.currentTarget.valueAsNumber;
        preview?.(Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === "Escape") {
          e.currentTarget.value = String(value);
          setDraft(null);
          e.currentTarget.blur();
        }
      }}
      onBlur={(e) => {
        const n = e.currentTarget.valueAsNumber;
        setDraft(null);
        preview?.();
        if (draft === null || !Number.isFinite(n) || locked()) return;
        const result = Math.min(max, Math.max(min, n));
        if (result !== value) change(result);
      }}
    />
  );
}

function Timing({
  clip,
  length,
  update,
}: {
  clip: VideoClip;
  length: number;
  update: (c: VideoClip) => void;
}) {
  const gap = minLength * clip.speed;
  const speed = (n: number) =>
    update({
      ...clip,
      speed: Math.min((clip.out - clip.in) / minLength, Math.max(0.25, Math.min(n, 4))),
    });
  return (
    <div class="narration-fields">
      <label>
        {t("sourceIn")}
        <Numeric
          name="sourceIn"
          value={clip.in}
          min={0}
          max={clip.out - gap}
          change={(n) => update({ ...clip, in: n })}
        />
      </label>
      <label>
        {t("sourceOut")}
        <Numeric
          name="sourceOut"
          value={clip.out}
          min={clip.in + gap}
          max={length}
          change={(n) => update({ ...clip, out: n })}
        />
      </label>
      <label>
        {t("speed")}
        <Numeric name="speed" value={clip.speed} min={0.25} max={4} step={0.05} change={speed} />
      </label>
      <label>
        {t("length")}
        <Numeric
          name="length"
          value={clipDuration(clip)}
          min={minLength}
          max={(clip.out - clip.in) * 4}
          change={(n) => speed((clip.out - clip.in) / n)}
        />
      </label>
    </div>
  );
}

export function AudioEditor() {
  const { originals, changeAudio, lengthOf } = useSequence();
  const displayName = (sound: Original) => streamName(current()?.originals.find(c => c.id === sound.id) ?? sound);
  const audio = originals.find((c) => c.id === selectedAudio.value);
  if (!audio) return null;
  const streams = audio.videoId ? originals.filter((c) => c.videoId === audio.videoId) : [];
  const update = (patch: Partial<Original>) =>
    changeAudio(originals.map((c) => (c.id === audio.id ? { ...c, ...patch } : c)));
  return (
    <div class="vo-form inspector">
      {streams.length > 1 ? (
        <select
          class="linked-streams"
          aria-label={t("stream")}
          disabled={locked()}
          value={audio.id}
          onChange={(e) => (selectedAudio.value = e.currentTarget.value)}
        >
          {streams.map((sound) => (
            <option key={sound.id} value={sound.id}>
              {displayName(sound)}
            </option>
          ))}
        </select>
      ) : (
        <strong>{displayName(audio)}</strong>
      )}
      <label>
        {t("audioTrack")}
        <select
          value={audio.lane ?? 0}
          disabled={locked()}
          onChange={(e) => update({ lane: Number(e.currentTarget.value) })}
        >
          {Array.from({ length: current()?.audioCount ?? 1 }, (_, key) => (
            <option key={key} value={key}>
              A{key + 1}
            </option>
          ))}
        </select>
      </label>
      <div class="narration-fields">
        <label>
          {t("start")}
          <Numeric
            name="start"
            value={audio.start}
            min={0}
            max={86400}
            change={(start) => update({ start })}
          />
        </label>
        <label>
          {t("gain")}
          <Numeric
            name="gain"
            value={audio.gainDb ?? 0}
            min={-60}
            max={24}
            step={1}
            change={(gainDb) => update({ gainDb })}
          />
        </label>
      </div>
      <Timing clip={audio} length={lengthOf(audio.source, true, audio.stream)} update={update} />
      <button disabled={locked()} onClick={() => void action(() => transcribeOriginal(audio.id))}>
        {t("recognizeOriginal")}
      </button>
      <div class="row">
        <button disabled={locked()} onClick={() => update({ muted: !audio.muted })}>
          {t(audio.muted ? "audioOn" : "audioOff")}
        </button>
        <button
          disabled={locked()}
          class="danger"
          onClick={() => {
            changeAudio(originals.filter((c) => c.id !== audio.id));
            openPanel("inspector");
          }}
        >
          <Trash2 />
          {t("removeClip")}
        </button>
      </div>
    </div>
  );
}

export function ClipEditor({ effects = false }: { effects?: boolean }) {
  const sections = effects ? effectGroups : groups;
  const parameters = sections.flatMap(([, fields]) => fields);
  const { items, move, update, remove, lengthOf, sourceClock, outputClock } =
    useSequence();
  const { player } = useApplication();
  const { fps } = usePreviewSettings();
  const frame = useCurrentFrame();
  const index = items.findIndex((i) => i.clip.id === selectedVideo.value);
  const item = items[index];
  const [ease, setEase] = useState<Keyframe["ease"]>("linear");
  const source = item?.clip.source;
  useEffect(() => {
    if (source && !item?.clip.graphic && !source.endsWith(".mp4"))
      void measure(source, locale.value).catch((e) => (error.value = String(e)));
  }, [source, locale.value]);
  if (!item) return null;
  const { clip, start, end } = item;
  const clock = clipClock(clip, start, end, fps, sourceClock, outputClock);
  const sampleTime = Math.max(clip.in, Math.min(clip.out, Number(clock.toSource(frame / fps).toFixed(6))));
  const tolerance = (0.5 * clip.speed) / fps + 1e-6;
  const values = transformAt(clip, sampleTime);
  const keysAt = (key: Parameter) => clip.keys?.[key] ?? [];
  const here = (key: Parameter) =>
    keysAt(key).find((k) => Math.abs(k.time - sampleTime) < tolerance);
  const times = Array.from(new Set(parameters.flatMap((key) => keysAt(key).map((k) => k.time))))
    .filter((n) => n >= clip.in && n < clip.out)
    .sort((a, b) => a - b);
  const prev = times.filter((n) => n < sampleTime - tolerance).at(-1);
  const next = times.find((n) => n > sampleTime + tolerance);
  const inside = frame >= toFrame(start, fps) && frame < toFrame(end, fps);
  const active = inside && parameters.find((key) => here(key));
  const seek = (time: number) => player.requestSeek(keyFrame(clock, time));
  function keyframe(key: Parameter, value: number, remove = false) {
    const existing = here(key);
    const curve = keysAt(key).filter((k) => k !== existing);
    if (!remove)
      curve.push({ time: existing?.time ?? sampleTime, value, ease: existing?.ease ?? ease });
    update(replaceCurve(clip, key, curve.sort((a, b) => a.time - b.time), value));
  }
  function editValue(key: Parameter, value: number) {
    if (keysAt(key).length && !inside) {
      error.value = t("returnClip");
      return;
    }
    if (keysAt(key).length) keyframe(key, value);
    else update({ ...clip, transform: { ...clip.transform, [key]: value } });
  }
  return (
    <div class="inspector vo-form" key={clip.id}>
      <div class="row clip-name">
        <strong title={sourceName(clip)}>{sourceName(clip)}</strong>
        <button
          class="icon"
          disabled={locked() || !index}
          title={t("earlier")}
          onClick={() => move(clip.id, index - 1)}
        >
          <ArrowLeft />
        </button>
        <button
          class="icon"
          disabled={locked() || index === items.length - 1}
          title={t("later")}
          onClick={() => move(clip.id, index + 2)}
        >
          <ArrowRight />
        </button>
        <button
          class="icon danger"
          title={t("removeClip")}
          disabled={locked()}
          onClick={() => remove(clip.id)}
        >
          <Trash2 />
        </button>
      </div>
      {effects ? (
        <MotionControls clip={clip} update={update} />
      ) : (
        <>
          <label>
            {t("clipStart")}
            <Numeric
              name="clipStart"
              min={index ? items[index - 1].end : 0}
              max={86400}
              value={start}
              change={(value) =>
                update({
                  ...clip,
                  gap: Math.max(
                    0,
                    sourceClock(value) - sourceClock(index ? items[index - 1].end : 0),
                  ),
                })
              }
            />
          </label>
          <Timing clip={clip} length={lengthOf(clip.source)} update={update} />
        </>
      )}
      <div class="row keybar">
        <button
          class="icon"
          title={t("previousKey")}
          disabled={prev === undefined}
          onClick={() => seek(prev!)}
        >
          <ChevronLeft />
        </button>
        <small>{time(sampleTime, 2)}</small>
        <button
          class="icon"
          title={t("nextKey")}
          disabled={next === undefined}
          onClick={() => seek(next!)}
        >
          <ChevronRight />
        </button>
        <select
          value={active ? here(active)!.ease : ease}
          aria-label={t("interpolation")}
          disabled={locked()}
          onChange={(e) => {
            const mode = e.currentTarget.value as Keyframe["ease"];
            setEase(mode);
            if (active) {
              const keys = { ...clip.keys };
              for (const key of parameters)
                if (here(key))
                  keys[key] = keysAt(key).map((k) => (k === here(key) ? { ...k, ease: mode } : k));
              update({ ...clip, keys });
            }
          }}
        >
          {["linear", "smooth", "hold"].map((mode) => (
            <option key={mode} value={mode}>
              {t(mode)}
            </option>
          ))}
        </select>
        <button
          class="icon"
          title={t(effects ? "resetFilters" : "resetTransform")}
          disabled={locked()}
          onClick={() => {
            if (parameters.some((key) => keysAt(key).length) && !confirm(t("resetKeys"))) return;
            const keys = { ...clip.keys };
            const transform = { ...clip.transform };
            for (const key of parameters) {
              delete keys[key];
              delete transform[key];
            }
            update({ ...clip, transform, keys });
          }}
        >
          <RotateCcw />
        </button>
      </div>
      {!inside && (
        <button onClick={() => player.requestSeek(toFrame(start, fps))}>
          {t("returnClip")}
        </button>
      )}
      {sections.map(([group, fields], i) => (
        <details key={group} open={i === 0}>
          <summary>{t(group)}</summary>
          {fields.map((key) => {
            const [min, max] = limits(key);
            const keyed = !!here(key);
            return (
              <div class="parameter" key={key}>
                <span>{t(key === "zoom" ? "scaleAll" : key)}</span>
                <Numeric
                  name={key}
                  value={values[key]}
                  min={min}
                  max={max}
                  step={1}
                  change={(value) => editValue(key, value)}
                />
                <button
                  disabled={locked() || !inside}
                  class="icon"
                  aria-pressed={keyed}
                  aria-label={t(keyed ? "deleteKey" : "addKey") + " · " + t(key === "zoom" ? "scaleAll" : key)}
                  data-tip={t(keyed ? "deleteKey" : "addKey") + " · " + t(key === "zoom" ? "scaleAll" : key) + "\n" + t("keyHint")}
                  onClick={() => keyframe(key, values[key], keyed)}
                >
                  <Diamond
                    fill={keysAt(key).length ? "currentColor" : "none"}
                    class={keysAt(key).length ? "keyed" : ""}
                  />
                </button>
              </div>
            );
          })}
        </details>
      ))}
    </div>
  );
}
