/** @jsxImportSource preact */
import { useRef } from "preact/hooks";
import { RotateCcw } from "lucide-preact";
import { targetFor } from "../../../src/narration/loudness";
import { host } from "./editor";
import "../../../editor/workspace/monitor.css";

const { engine, levels, running, current, t } = host;

export const label = (key: string) => t("mx_" + key);
export const format = (v?: number) =>
  v === undefined || !Number.isFinite(v) || v < -90 ? "—" : v.toFixed(1);

const loudnessKeys = ["momentary", "short", "integrated"] as const;
const dbTicks = [24, 12, 0, -6, -12, -18, -24, -36, -48, -60];
const luTicks = [9, 6, 3, 0, -3, -6, -9, -12, -15, -18, -21];
// Both scales put zero at the fader's unity position.
const dbPosition = (db: number) => ((24 - db) / 84) * 100;
const luPosition = (lu: number) => dbPosition((lu * 24) / 9);

export function Scale({
  ticks,
  position,
}: {
  ticks: number[];
  position?: (n: number) => number;
}) {
  const top =
    position ?? ((v: number) => (100 * (ticks[0] - v)) / (ticks[0] - ticks[ticks.length - 1]));
  return (
    <div class="mx-scale">
      {ticks.map((v) => (
        <small key={v} data-tick={v} style={{ top: top(v) + "%" }}>
          {v > 0 ? "+" + v : v}
        </small>
      ))}
    </div>
  );
}

function Level({
  name,
  position,
  title,
  peak,
}: {
  name: string;
  position: number;
  title: string;
  peak?: number;
}) {
  const empty = running.value ? Math.min(100, Math.max(0, position)) : 100;
  return (
    <div class="mx-level" title={title}>
      <small>{name}</small>
      <i>
        <b style={{ clipPath: "inset(" + empty + "% 0 0 0)" }} />
        {running.value && peak !== undefined && peak >= -60 && (
          <span
            class="mx-peak-hold"
            style={{ top: Math.max(0, dbPosition(peak)) + "%" }}
            title={format(peak) + " dB"}
            data-warn={peak >= -12}
            data-clip={peak >= 0}
          />
        )}
      </i>
    </div>
  );
}

export function ChannelMeter({
  lane,
  db,
  change,
}: {
  lane: number;
  db: number;
  change: (db: number) => void;
}) {
  const d = levels.value[lane];
  const settings = current()?.settings;
  const target = targetFor(settings);
  const mono = settings?.channels === 1;
  return (
    <div class="mx-metering">
      <div class="mx-gain">
        <Value
          name={label("volume")}
          unit="dB"
          min={-60}
          max={24}
          step={0.1}
          value={db}
          onReset={() => change(0)}
          change={change}
        />
        <strong class="mx-goal" title={t("ps_target")}>
          {target} <small>LUFS</small>
        </strong>
        <Scale ticks={dbTicks} position={dbPosition} />
        <div class="mx-stereo">
          <Level
            name={mono ? "M" : "L"}
            position={dbPosition(d?.left ?? -Infinity)}
            peak={d?.heldLeft}
            title={format(d?.left) + " dB"}
          />
          {!mono && (
            <Level
              name="R"
              position={dbPosition(d?.right ?? -Infinity)}
              peak={d?.heldRight}
              title={format(d?.right) + " dB"}
            />
          )}
        </div>
        <div class="mx-relative">
          <Level
            name="LU"
            position={luPosition((d?.momentary ?? -Infinity) - target)}
            title={label("momentary") + " · " + format(d?.momentary) + " LUFS"}
          />
          <Scale ticks={luTicks} position={luPosition} />
        </div>
      </div>
      <div class="mx-readings">
        <div>
          <strong>LUFS</strong>
          <button
            type="button"
            class="icon"
            title={label("resetMeter")}
            onClick={() => engine.reset()}
          >
            <RotateCcw />
          </button>
        </div>
        {loudnessKeys.map((key, i) => (
          <div key={key}>
            <small>
              <span>{"MSI"[i]}</span>
              {label(key)}
            </small>
            <b>{format(d?.[key])}</b>
          </div>
        ))}
        {lane === -1 && (
          <div>
            <small>dBTP</small>
            <b class={(d?.peak ?? -1) >= 0 ? "danger" : ""}>{format(d?.peak)}</b>
          </div>
        )}
      </div>
    </div>
  );
}

export function LoudnessIcon() {
  const d = levels.value[-1];
  const target = targetFor(current()?.settings);
  const delta = (d?.integrated ?? -Infinity) - target;
  const mono = current()?.settings?.channels === 1;
  const channels = mono ? ["M"] : ["L", "R"];
  const reading = (index: number) => running.value ? (index ? d?.right : d?.left) ?? -Infinity : -Infinity;
  const details = [
    label("loudness") + " · Bus 1 · " + target + " LUFS",
    channels.map((ch, i) => ch + "  " + format(reading(i)) + " dB").join("   "),
    ...loudnessKeys.map((k) => label(k) + "  " + format(d?.[k]) + " LUFS"),
    "LRA  " + format(d?.lra) + " LU",
    "Δ  " + (delta > 0 ? "+" : "") + format(delta) + " LU",
    format(d?.peak) + " dBTP",
  ].join("\n");
  return (
    <span class="mx-loudness-icon" role="img" aria-label={details} title={details}>
      {channels.map((channel, index) => {
        const db = reading(index);
        const peak = running.value ? (index ? d?.heldRight : d?.heldLeft) ?? -Infinity : -Infinity;
        const empty = Math.max(0, Math.min(100, (-db / 60) * 100));
        return (
          <i key={channel} data-channel={channel} data-lit={db > -60}>
            <b style={{ clipPath: "inset(" + empty + "% 0 0)" }} />
            {peak > -60 && <em style={{ bottom: Math.min(96, 100 + peak / .6) + "%" }} data-over={peak >= 0} />}
          </i>
        );
      })}
    </span>
  );
}

export function Value({
  name,
  value,
  min,
  max,
  step = 1,
  change,
  unit = "",
  onReset,
  logarithmic = false,
  knob = false,
}: {
  name: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  change: (v: number) => void;
  unit?: string;
  onReset?: () => void;
  logarithmic?: boolean;
  knob?: boolean;
}) {
  const drag = useRef({ y: 0, start: 0 });
  const fraction = logarithmic
    ? Math.log(value / min) / Math.log(max / min)
    : (value - min) / (max - min);
  // Faders use 0 dB as their reference; fill from it to the current level so
  // the length shows the deviation and the color distinguishes boost from cut.
  const reference = Math.max(0, Math.min(1, (0 - min) / (max - min)));
  const fillFrom = Math.min(fraction, reference) * 100 + "%";
  const fillTo = Math.max(fraction, reference) * 100 + "%";
  const fillColor = fraction < reference ? "var(--blue)" : "var(--gold)";
  return (
    <label class={knob ? "mx-value mx-knob" : "mx-value"}>
      <span>
        {name} <small>{unit}</small>
      </span>
      {knob && (
        <span
          class="mx-dial"
          style={{ "--turn": fraction * 270 + "deg" }}
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { y: e.clientY, start: fraction };
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const pos = Math.max(
              0,
              Math.min(1, drag.current.start + (drag.current.y - e.clientY) / 160),
            );
            const raw = logarithmic ? min * (max / min) ** pos : min + pos * (max - min);
            change(Number((min + Math.round((raw - min) / step) * step).toFixed(3)));
          }}
        />
      )}
      <input
        type="range"
        min={logarithmic ? 0 : min}
        max={logarithmic ? 1 : max}
        step={logarithmic ? 0.00001 : step}
        value={logarithmic ? Math.log(value / min) / Math.log(max / min) : value}
        style={
          knob
            ? undefined
            : { "--fill-start": fillFrom, "--fill-end": fillTo, "--fill-color": fillColor }
        }
        aria-label={name}
        aria-valuetext={logarithmic ? value + " Hz" : undefined}
        onDblClick={onReset}
        tabIndex={knob ? -1 : 0}
        onInput={(e) => {
          const n = e.currentTarget.valueAsNumber;
          change(logarithmic ? Math.round(min * (max / min) ** n) : n);
        }}
        onKeyDown={(e) => {
          if (!logarithmic) return;
          if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
          e.preventDefault();
          const direction = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : -1;
          change(Math.max(min, Math.min(max, value + direction * step)));
        }}
      />
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={name}
        onInput={(e) => {
          const n = e.currentTarget.valueAsNumber;
          if (Number.isFinite(n) && n >= min && n <= max) change(n);
        }}
        onBlur={(e) => (e.currentTarget.value = String(value))}
      />
    </label>
  );
}
