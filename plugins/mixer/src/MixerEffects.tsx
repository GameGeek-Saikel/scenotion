/** @jsxImportSource preact */
import { audioCode, audioLanes } from "../../../src/narration/lanes";
import { host } from "./editor";
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { createPortal } from "preact/compat";
import { ChevronDown, ExternalLink, RotateCcw, X } from "lucide-preact";
import {
  dbGain,
  equalizer,
  eqShapeOf,
  eqShapes,
  eqTypes,
  eqTypeOf,
  isCutoff,
  reduction,
  toDb,
  type AudioChannels,
  type Channel,
  type Band,
  type EqType,
  type EqShape,
} from "../../../src/narration/mixer";
import { targetFor } from "../../../src/narration/loudness";
import type { Section } from "../../../src/narration/presets";
import { format, label, Scale, Value } from "./MixerControls";
import { Dropdown } from "../../../editor/workspace/Controls";
import "./mixerEffects.css";

const { installTooltips, levels, busy, current, error, mixError, phase, saveMix, t, usePlayer } = host;

type EffectProps = {
  lane: number;
  c: Channel;
  sourceChannels: AudioChannels;
  kind: Section;
  patch: (p: Partial<Channel>) => void;
  listen: boolean;
  setListen: (v: boolean) => void;
};

const bandPaths = {
  peak: "M2 8h4c3 0 3-5 6-5s3 5 6 5h4M6 8c3 0 3 5 6 5s3-5 6-5",
  lowShelf: "M2 3h5c4 0 4 5 8 5h7M2 13h5c4 0 4-5 8-5",
  highShelf: "M2 8h7c4 0 4-5 8-5h5M9 8c4 0 4 5 8 5h5",
  highPass: "M2 14 8 7a6 6 0 0 1 5-2h9",
  lowPass: "M2 5h9a6 6 0 0 1 5 2l6 7",
};

function BandShape({ shape }: { shape: EqShape }) {
  return (
    <svg class="mx-band-shape" viewBox="0 0 24 16" fill="none" aria-hidden="true">
      <path d={bandPaths[shape]} stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
    </svg>
  );
}

const bound = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const panPosition = (pan: number, depth: number, perspective = false) => ({
  left: 50 + (pan / 2) * (perspective ? 0.55 + 0.0045 * depth : 1) + "%",
  top: depth + "%",
});

function PanMarkers({
  c,
  sourceChannels,
  perspective = false,
}: Pick<EffectProps, "c" | "sourceChannels"> & { perspective?: boolean }) {
  const angle = (c.rotation * Math.PI) / 180;
  return (
    <>
      {sourceChannels > 1 &&
        Array.from({ length: sourceChannels }, (_, i) => {
          const offset = (i / (sourceChannels - 1) - 0.5) * c.width;
          const pan = bound(c.pan + 2 * offset * Math.cos(angle), -100, 100);
          const depth = bound(c.depth + offset * Math.sin(angle), 0, 100);
          return <i key={i} class="mx-pan-source" style={panPosition(pan, depth, perspective)} />;
        })}
      <b class="mx-pan-center" style={panPosition(c.pan, c.depth, perspective)} />
    </>
  );
}

export function EffectThumbnail({
  kind,
  c,
  sourceChannels,
}: Pick<EffectProps, "c" | "kind" | "sourceChannels">) {
  const settings = current()?.settings;
  if (kind === "normalize")
    return (
      <span class="mx-mini-target">
        <strong>{targetFor(settings)}</strong>
        <span>LUFS</span>
      </span>
    );
  if (kind === "pan")
    return settings?.channels === 1 && sourceChannels === 1 ? (
      <span class="mx-mini-target">{t("ps_mono")}</span>
    ) : (
      <span class="mx-mini-pan">
        <PanMarkers c={c} sourceChannels={sourceChannels} />
      </span>
    );
  return <Graph c={c} kind={kind} />;
}

function Graph({
  c,
  kind,
  patch,
}: Pick<EffectProps, "c" | "kind"> & Partial<Pick<EffectProps, "patch">>) {
  const fillId = useId();
  const rate = current()?.settings?.sampleRate ?? 48000;
  const filters = kind === "eq" ? equalizer(rate, c.bands, eqTypeOf(c)) : [];
  const dynamics = kind === "dynamics";
  const ess = kind === "deEss";
  const low = ess ? 350 : 20,
    ratio = ess ? 10000 / 350 : 1100;
  const frequencyX = (hz: number) => Math.log(hz / low) / Math.log(ratio);
  const height = (db: number) => (dynamics ? -db / 60 : ess ? (6 - db) / 24 : 0.5 - db / 40);
  function response(x: number) {
    const hz = low * ratio ** x;
    const db = 60 * x - 60;
    if (kind === "eq")
      return (
        c.trim + filters.reduce((v, f) => v + toDb(f.magnitude((2 * Math.PI * hz) / rate)), 0)
      );
    if (dynamics) {
      const gate = c.gate
        ? Math.max(
            -(c.gateRange ?? 60),
            Math.min(0, (c.expander ? (c.gateRatio ?? 2) - 1 : 2) * (db - c.floor)),
          )
        : 0;
      const wet = dbGain(gate + c.makeup - (c.compressor ? reduction(db, c) : 0));
      return Math.min(c.limiter ? c.ceiling : 30, db + toDb(wet + ((1 - wet) * c.dry) / 100));
    }
    const width =
      c.range === "narrow" ? 0.055 : c.range === "wide" ? 0.5 : hz > c.frequency ? 100 : 0.2;
    return -c.amount * 0.18 * Math.exp(-(Math.log2(hz / c.frequency) ** 2) / width);
  }
  const samples = 700;
  const points = Array.from(
    { length: samples + 1 },
    (_, i) => (700 * i) / samples + "," + 200 * height(response(i / samples)),
  ).join(" ");
  const threshold = dynamics && c.compressor && (
    <line
      class="mx-threshold"
      x1={700 * (1 + c.threshold / 60)}
      x2={700 * (1 + c.threshold / 60)}
      y1="0"
      y2="200"
      stroke="var(--blue)"
      strokeWidth="1.5"
      vectorEffect="non-scaling-stroke"
    />
  );
  const vertical = dynamics
    ? [-60, -45, -30, -15, 0]
    : ess
      ? [500, 1000, 2000, 4000, 8000]
      : [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const horizontal = dynamics
    ? [0, -15, -30, -45, -60]
    : ess
      ? [6, 0, -6, -12, -18]
      : [20, 15, 10, 5, 0, -5, -10, -15, -20];
  const baseline = dynamics ? 200 : height(0) * 200;
  const tickPosition = (tick: number) => (dynamics ? 1 + tick / 60 : frequencyX(tick));
  const plot = (
    <svg class="mx-chart" viewBox="0 0 700 200" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={fillId} x2="0" y2="1">
          <stop stop-color="currentColor" stop-opacity=".28" />
          <stop offset="1" stop-color="currentColor" stop-opacity=".04" />
        </linearGradient>
      </defs>
      {!patch && (
        <g class="mx-mini-grid">
          {vertical.map((tick) => {
            const x = 700 * tickPosition(tick);
            return <line key={tick} x1={x} x2={x} y2="200" vectorEffect="non-scaling-stroke" />;
          })}
          <line
            y1={height(0) * 200}
            y2={height(0) * 200}
            x2="700"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      )}
      {dynamics && <path class="mx-reference" d="M0 200L700 0" />}
      <polygon points={`0,${baseline} ${points} 700,${baseline}`} fill={`url(#${fillId})`} />
      {threshold}
      <polyline
        class="mx-response"
        points={points}
        fill="none"
        stroke="currentColor"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
  if (!patch) return plot;

  function node(i: number, x: number, y: number) {
    return (
      <span
        key={i}
        class="mx-node"
        data-node={i + 1}
        aria-hidden="true"
        style={{ left: 100 * x + "%", top: 100 * bound(y, 0, 1) + "%" }}
        onPointerDown={(e) => {
          if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const box = e.currentTarget.parentElement!.getBoundingClientRect();
          const u = bound((e.clientX - box.left) / box.width, 0, 1);
          const v = bound((e.clientY - box.top) / box.height, 0, 1);
          const hz = Math.round(low * ratio ** u);
          if (kind === "eq") {
            const db = bound(Math.round((0.5 - v) * 400) / 10, -20, 20);
            patch?.({
              bands: c.bands.map((b, j) =>
                i !== j ? b : { ...b, hz, db: isCutoff(eqShapeOf(b, j)) ? b.db : db },
              ),
            });
          } else if (dynamics) {
            patch?.({ threshold: Math.round(600 * (u - 1)) / 10 });
          } else {
            patch?.({
              frequency: bound(hz, 700, 9000),
              amount: bound(Math.round(((v - 0.25) * 24) / 0.018) / 10, 0, 100),
            });
          }
        }}
      >
        {kind === "eq" ? i + 1 : ""}
      </span>
    );
  }
  return (
    <div class="mx-plot">
      <div class="mx-grid">
        {horizontal.map((db) => (
          <div
            class="mx-db"
            data-zero={db === 0}
            key={db}
            style={{ top: height(db) * 100 + "%" }}
          >
            <span>
              {db > 0 ? "+" : ""}
              {db}
            </span>
          </div>
        ))}
        {vertical.map((tick) => (
          <div class="mx-tick" key={tick} style={{ left: 100 * tickPosition(tick) + "%" }}>
            <span>{tick >= 1000 ? tick / 1000 + "k" : tick}</span>
          </div>
        ))}
        {plot}
        {kind === "eq"
          ? c.bands.map((b, i) => b.on && node(i, frequencyX(b.hz), height(isCutoff(eqShapeOf(b, i)) ? 0 : b.db)))
          : dynamics
            ? c.compressor &&
              node(0, 1 + c.threshold / 60, height(response(1 + c.threshold / 60)))
            : node(0, frequencyX(c.frequency), height(-c.amount * 0.18))}
      </div>
      <small class="mx-axis">dB</small>
      <small>{dynamics ? "dB" : "Hz"}</small>
    </div>
  );
}

function Meters({
  keyInput = false,
  lane,
  input = false,
  ess = false,
}: {
  lane: number;
  keyInput?: boolean;
  input?: boolean;
  ess?: boolean;
}) {
  const d = levels.value[lane];
  const values = input
    ? [keyInput ? d?.keyDb : d?.inputDb]
    : ess
      ? [d?.ess]
      : [d?.gateGr, d?.gr, d?.limitGr];
  const names = input
    ? [label(keyInput ? "key" : "input")]
    : ess
      ? [label("ess")]
      : ["E/G", "C", "L"];
  return (
    <div class="mx-bank">
      <Scale ticks={[0, -10, -20, -30, -40, -50]} />
      {values.map((v, i) => (
        <div class="mx-meter" key={i}>
          <small>{names[i]}</small>
          <i
            style={{
              height:
                (input ? bound(100 + (v ?? -100) * 2, 0, 100) : bound((v ?? 0) * 2, 0, 100)) +
                "%",
              ...(input ? { bottom: 0 } : { top: 0 }),
            }}
          />
          <output>{format(v)}</output>
        </div>
      ))}
    </div>
  );
}

function Effects({
  lane,
  c,
  sourceChannels,
  kind,
  patch,
  listen,
  setListen,
  perspective,
}: EffectProps & { perspective: boolean }) {
  function position(e: { currentTarget: HTMLDivElement; clientX: number; clientY: number }) {
    const rect = e.currentTarget.getBoundingClientRect();
    const y = bound((e.clientY - rect.top) / rect.height, 0, 1);
    const scale = perspective ? 0.55 + 0.45 * y : 1;
    const x = ((e.clientX - rect.left) / rect.width - 0.5) / scale;
    patch({ pan: Math.round(bound(x * 200, -100, 100)), depth: Math.round(100 * y) });
  }
  const defaults: Partial<Channel> = {
    gateRange: 60,
    gateRatio: 2,
    gateAttack: 0.5,
    gateHold: 0,
    gateRelease: 93,
    limitAttack: 0.71,
    limitHold: 0,
    limitRelease: 93,
    spread: 0,
    extend: -60,
  };
  const field = (k: keyof Channel, min: number, max: number, unit = "", step = 1) => (
    <Value
      knob={k !== "makeup" && k !== "trim"}
      name={label(k === "pan" ? "lr" : k)}
      value={Number(c[k] ?? defaults[k])}
      min={min}
      max={max}
      step={step}
      unit={unit}
      change={(v) => patch({ [k]: v })}
    />
  );
  const toggle = (key: keyof Channel) => (
    <button
      type="button"
      class="mx-toggle"
      aria-pressed={!!c[key]}
      onClick={() => patch({ [key]: !c[key] })}
    >
      {label(key)}
    </button>
  );
  const select = (key: "response" | "range", values: string[]) => (
    <div class="mx-radios">
      <strong>{label(key)}</strong>
      {values.map((v) => (
        <label key={v}>
          <input
            type="radio"
            name={key}
            checked={c[key] === v}
            onChange={() => patch({ [key]: v })}
          />
          {label(v)}
        </label>
      ))}
    </div>
  );
  const band = (i: number, change: Partial<Band>) =>
    patch({ bands: c.bands.map((b, index) => (i === index ? { ...b, ...change } : b)) });
  return (
    <div class="mx-effects">
      {(kind === "deEss" || kind === "eq" || kind === "dynamics") && (
        <div class="mx-analysis">
          {kind === "dynamics" && <Meters lane={lane} input />}
          <Graph c={c} kind={kind} patch={patch} />
          {kind !== "eq" && <Meters lane={lane} ess={kind === "deEss"} />}
          {kind !== "deEss" && (
            <div class="mx-fader">
              {field(kind === "eq" ? "trim" : "makeup", -20, 20, "dB", 0.1)}
            </div>
          )}
          {kind === "dynamics" && <Meters lane={lane} input keyInput />}
        </div>
      )}
      {kind === "eq" && (
        <>
          <div class="mx-bands">
            {c.bands.map((b, i) => {
              const selectedShape = eqShapeOf(b, i);
              const cutoff = i < 3 ? "highPass" : "lowPass";
              const shapes = eqShapes.filter((shape) => !isCutoff(shape) || shape === cutoff);
              return (
                <div key={i}>
                  <div class="mx-band-head">
                    <button
                      class="mx-toggle"
                      type="button"
                      aria-pressed={b.on}
                      onClick={() => band(i, { on: !b.on })}
                    >
                      Band {i + 1}
                    </button>
                    <Dropdown
                      name={"mx-shape-" + i}
                      buttonClass="mx-shape-toggle"
                      label={"Band " + (i + 1) + " · " + label(selectedShape)}
                      align="end"
                      role="menu"
                      trigger={
                        <>
                          <BandShape shape={selectedShape} />
                          <ChevronDown aria-hidden="true" />
                        </>
                      }
                    >
                      {shapes.map((shape) => (
                        <button
                          type="button"
                          key={shape}
                          role="menuitemradio"
                          tabIndex={-1}
                          title={label(shape)}
                          aria-label={label(shape)}
                          aria-checked={selectedShape === shape}
                          onClick={() => band(i, { shape })}
                        >
                          <BandShape shape={shape} />
                        </button>
                      ))}
                    </Dropdown>
                  </div>
                  <Value
                    knob
                    name={label("frequency")}
                    logarithmic
                    min={20}
                    max={22000}
                    value={b.hz}
                    change={(hz) => band(i, { hz })}
                  />
                  {isCutoff(selectedShape) ? (
                    <div class="mx-steps">
                      {[6, 12, 18, 24].map((v) => (
                        <button
                          type="button"
                          title={v + " dB/oct"}
                          aria-pressed={b.slope === v}
                          onClick={() => band(i, { slope: v })}
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <>
                      <div class="mx-steps">
                        {["L", "ML", "MH", "H"].map((region, index) => {
                          const bounds = [20, 400, 1000, 8000, 22001];
                          const active = b.hz >= bounds[index] && b.hz < bounds[index + 1];
                          return (
                            <button
                              type="button"
                              key={region}
                              aria-pressed={active}
                              title={bounds[index] + "–" + (bounds[index + 1] - 1) + " Hz"}
                              onClick={() => {
                                if (!active) band(i, { hz: [100, 650, 3200, 12000][index] });
                              }}
                            >
                              {region}
                            </button>
                          );
                        })}
                      </div>
                      <Value
                        knob
                        name={label("gain")}
                        min={-20}
                        max={20}
                        step={0.1}
                        value={b.db}
                        change={(db) => band(i, { db })}
                      />
                      <Value
                        knob
                        name={label("quality")}
                        min={0.3}
                        max={12}
                        step={0.1}
                        value={b.q}
                        change={(q) => band(i, { q })}
                      />
                      <details open={!!b.dynamic}>
                        <summary data-tip={label("dynamic")}>Δ EQ</summary>
                        <Value
                          knob
                          name="Δ"
                          min={0}
                          max={24}
                          step={0.1}
                          value={b.dynamic ?? 0}
                          change={(dynamic) => band(i, { dynamic })}
                        />
                        {!!b.dynamic && (
                          <Value
                            knob
                            name="T"
                            min={-70}
                            max={0}
                            step={0.1}
                            value={b.threshold ?? -24}
                            change={(threshold) => band(i, { threshold })}
                          />
                        )}
                      </details>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
      {kind === "deEss" && (
        <div class="mx-fields">
          <section>
            <strong>{label("region")}</strong>
            <div>
              {field("frequency", 700, 9000, "Hz")}
              {select("range", ["narrow", "wide", "high"])}
            </div>
          </section>
          <section>
            <strong>{label("deEss")}</strong>
            {field("amount", 0, 100, "%", 0.1)}
          </section>
          <section>{select("response", ["slow", "medium", "fast"])}</section>
        </div>
      )}
      {kind === "dynamics" && (
        <div class="mx-fields">
          <section>
            <div>
              {toggle("gate")}
              <button
                type="button"
                aria-pressed={!!c.expander}
                onClick={() => patch({ expander: !c.expander })}
              >
                {label("expander")}
              </button>
            </div>
            <div>
              {field("floor", -80, 0, "dB", 0.1)}
              {field("gateRange", 0, 60, "dB")}
              {field("gateRatio", 1, 13, "∶1", 0.1)}
              {field("gateAttack", 0.5, 100, "ms", 0.01)}
              {field("gateHold", 0, 4000, "ms")}
              {field("gateRelease", 5, 4000, "ms")}
            </div>
          </section>
          <section>
            {toggle("compressor")}
            <div>
              {field("threshold", -60, 0, "dB", 0.1)}
              {field("ratio", 1, 20, "∶1", 0.1)}
              {field("knee", 0, 100, "%")}
              {field("dry", 0, 100, "%")}
              {field("attack", 0.1, 100, "ms", 0.1)}
              {field("hold", 0, 4000, "ms")}
              {field("release", 5, 4000, "ms")}
              <div class="mx-key">
                {label("key")}
                <select
                  aria-label={label("key")}
                  value={c.sidechain ?? ""}
                  onChange={(e) =>
                    patch({
                      sidechain:
                        e.currentTarget.value === ""
                          ? undefined
                          : Number(e.currentTarget.value),
                    })
                  }
                >
                  <option value="">{label("internal")}</option>
                  {audioLanes(current()?.audioCount ?? 0, !!current()?.narration).map((i) => (
                    <option key={i} value={i}>
                      {audioCode(i)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={c.sidechain === undefined || !c.dynamics || c.bypass}
                  aria-pressed={listen}
                  onClick={() => setListen(!listen)}
                >
                  {label("keyListen")}
                </button>
              </div>
            </div>
          </section>
          <section>
            {toggle("limiter")}
            <div>
              {field("ceiling", -30, 0, "dB", 0.1)}
              {field("limitAttack", 0.1, 30, "ms", 0.01)}
              {field("limitHold", 0, 4000, "ms")}
              {field("limitRelease", 5, 4000, "ms")}
            </div>
          </section>
        </div>
      )}
      {kind === "pan" &&
        (current()?.settings?.channels === 1 && sourceChannels === 1 ? (
          <p>{label("mono")}</p>
        ) : (
          <>
            <div class="mx-spatial">
              <div
                class="mx-pad" data-tip={label("stereo")}
                data-perspective={perspective}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  position(e);
                }}
                onPointerMove={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) position(e);
                }}
              >
                <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
                  {perspective ? (
                    Array.from({ length: 9 }, (_, i) => (
                      <g key={i}>
                        <line x1={22.5 + i * 6.875} x2={i * 12.5} y1="0" y2="100" />
                        <line
                          x1={22.5 * (1 - i / 8)}
                          x2={100 - 22.5 * (1 - i / 8)}
                          y1={i * 12.5}
                          y2={i * 12.5}
                        />
                      </g>
                    ))
                  ) : (
                    <>
                      <path class="mx-pan-axis" d="M50 0V100M0 50H100" />
                      <rect class="mx-pan-reference" x="25" y="25" width="50" height="50" />
                    </>
                  )}
                </svg>
                <span class="left">L</span>
                <span class="right">R</span>
                <span class="front">F</span>
                <span class="back">B</span>
                <PanMarkers c={c} sourceChannels={sourceChannels} perspective={perspective} />
              </div>
              <div class="mx-fields">
                {field("pan", -100, 100)}
                {field("depth", 0, 100, "%")}
                {field("rotation", 0, 360, "°")}
                {field("width", 0, 200, "%")}
                {field("spread", 0, 100, "%")}
                {field("extend", -60, 10, "dB", 0.1)}
              </div>
            </div>
          </>
        ))}
      {kind === "normalize" && (
        <>
          <div class="mx-target">
            <span>{t("ps_target")}</span>
            <strong>{targetFor(current()?.settings)} LUFS</strong>
          </div>
          <p>{label("adaptive")}</p>
        </>
      )}
    </div>
  );
}

export function EffectWindow({
  presets,
  notice,
  close,
  restore,
  ...props
}: EffectProps & {
  presets: ComponentChildren;
  notice: string;
  close: () => void;
  restore?: () => void;
}) {
  const { kind, c, patch, listen, setListen } = props;
  const player = usePlayer();
  const [perspective, setPerspective] = useState(false);
  const [popup, setPopup] = useState<{ view: Window; themeSource: HTMLElement } | null>(null);
  const [popupBlocked, setPopupBlocked] = useState(false);
  const [side, setSide] = useState(0);
  const comparison = useRef([c, c]);
  const compare = (next: number) => {
    if (side === next) return;
    comparison.current[side] = c;
    patch(comparison.current[next]);
    setSide(next);
  };
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const drag = useRef({ x: 0, y: 0 });
  const movedByUser = useRef(false);
  const title = label(kind);
  function detach() {
    const el = dialog.current!;
    const themeSource = el.closest<HTMLElement>(".workspace")!;
    const width = kind === "eq" || kind === "dynamics" ? 1160 : kind === "normalize" ? 470 : 810;
    const view = window.open("about:blank", "_blank", `popup,width=${width},height=760`);
    if (!view) {
      setPopupBlocked(true);
      return;
    }
    view.opener = null;
    const doc = view.document;
    installTooltips(doc);
    doc.title = title;
    doc.documentElement.lang = document.documentElement.lang;
    doc.documentElement.dir = document.documentElement.dir;
    const base = doc.createElement("base");
    base.href = document.baseURI;
    doc.head.append(base);
    for (const sheet of document.head.querySelectorAll('style, link[rel~="stylesheet"]')) {
      doc.head.append(doc.importNode(sheet, true));
    }
    doc.body.classList.add("sn", "workspace", "mx-popout");
    doc.body.dataset.theme = themeSource.dataset.theme;
    setPopupBlocked(false);
    setPopup({ view, themeSource });
  }
  function move(x: number, y: number) {
    const el = dialog.current!;
    el.style.margin = "0";
    el.style.left = bound(x, 0, window.innerWidth - el.offsetWidth) + "px";
    el.style.top = bound(y, 0, window.innerHeight - el.offsetHeight) + "px";
  }
  useLayoutEffect(() => {
    if (popup) {
      const { view, themeSource } = popup;
      const keys = (e: KeyboardEvent) => {
        if (
          e.key === "Escape" &&
          !busy.peek() &&
          !view.document.querySelector(".dropdown:popover-open")
        ) {
          e.preventDefault();
          close();
        } else if (
          e.code === "Space" &&
          !e.repeat &&
          !e.ctrlKey &&
          !e.altKey &&
          !e.metaKey &&
          phase.peek() === "idle" &&
          !(e.target as HTMLElement).closest?.("button,input,select,textarea,[contenteditable]")
        ) {
          e.preventDefault();
          player.togglePlayback();
        }
      };
      const theme = new MutationObserver(() => {
        view.document.body.dataset.theme = themeSource.dataset.theme;
      });
      theme.observe(themeSource, { attributeFilter: ["data-theme"] });
      view.addEventListener("pagehide", close);
      view.addEventListener("keydown", keys);
      heading.current?.focus({ preventScroll: true });
      return () => {
        theme.disconnect();
        view.removeEventListener("pagehide", close);
        view.removeEventListener("keydown", keys);
        if (!view.closed) view.close();
      };
    }
    const el = dialog.current!;
    el.showPopover();
    const fit = () => {
      if (!movedByUser.current) {
        move((window.innerWidth - el.offsetWidth) / 2, (window.innerHeight - el.offsetHeight) / 2);
        return;
      }
      const { left, top } = el.getBoundingClientRect();
      move(left, top);
    };
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        document.querySelector("dialog:modal, .dropdown:popover-open")
      )
        return;
      event.preventDefault();
      if (!busy.peek()) close();
    };
    fit();
    heading.current?.focus({ preventScroll: true });
    const resize = new ResizeObserver(fit);
    resize.observe(el);
    window.addEventListener("resize", fit);
    window.addEventListener("keydown", escape, true);
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", fit);
      window.removeEventListener("keydown", escape, true);
      if (el.matches(":popover-open")) el.hidePopover();
    };
  }, [popup]);
  const status = mixError.value || error.value || (popupBlocked ? label("popupBlocked") : notice);
  const panel = (
    <dialog
      ref={dialog}
      class="mx-module"
      data-kind={kind}
      data-preview={kind}
      aria-label={title}
      open={!!popup}
      popover={popup ? undefined : "manual"}
    >
      <header
        onPointerDown={(e) => {
          if (popup || e.button !== 0 || (e.target as HTMLElement).closest("button,label,input")) return;
          const { left, top } = dialog.current!.getBoundingClientRect();
          drag.current = { x: e.clientX - left, y: e.clientY - top };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            movedByUser.current = true;
            move(e.clientX - drag.current.x, e.clientY - drag.current.y);
          }
        }}
      >
        <h2 ref={heading} title={title} tabIndex={-1}>
          {title}
        </h2>
        {!popup && (
          <button
            type="button"
            class="icon mx-detach"
            aria-label={label("detachEdit")}
            title={label("detachEdit")}
            onClick={detach}
          >
            <ExternalLink />
          </button>
        )}
        <button
          type="button"
          class="icon mx-restore-edit"
          aria-label={label("restoreEdit")}
          title={label("restoreEdit")}
          disabled={!restore || busy.value}
          onClick={restore}
        >
          <RotateCcw />
        </button>
        <button
          type="button"
          class="icon"
          aria-label={t("close")}
          title={t("close")}
          disabled={busy.value}
          onClick={close}
        >
          <X />
        </button>
      </header>
      <div class="mx-module-body">
        <fieldset disabled={busy.value}>
          {status && (
            <div class="mx-module-status">
              <small role="status" class={mixError.value || error.value || popupBlocked ? "danger" : ""}>
                {status}
              </small>
              {mixError.value && (
                <button type="button" onClick={saveMix}>
                  {label("retry")}
                </button>
              )}
            </div>
          )}
          <div class="mx-module-tools">
            {presets}
            {kind !== "normalize" && (
              <div class="mx-ab">
                <button type="button" aria-pressed={side === 0} onClick={() => compare(0)}>
                  A
                </button>
                <button
                  type="button"
                  title={label("ab")}
                  onClick={() => {
                    if (side === 0) comparison.current[1] = c;
                    else patch(comparison.current[0]);
                  }}
                >
                  →
                </button>
                <button type="button" aria-pressed={side === 1} onClick={() => compare(1)}>
                  B
                </button>
              </div>
            )}
            <div class="grow" />
            {kind === "eq" && (
              <label class="mx-choice">
                {label("eqType")}
                <select
                  value={eqTypeOf(c)}
                  onChange={(e) => patch({ eqType: e.currentTarget.value as EqType })}
                >
                  {eqTypes.map((type) => (
                    <option key={type} value={type}>
                      {label(type)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {kind === "pan" && (current()?.settings?.channels !== 1 || props.sourceChannels > 1) && (
              <button
                type="button"
                class="mx-perspective"
                title={label("perspective")}
                aria-pressed={perspective}
                onClick={() => setPerspective(!perspective)}
              >
                3D
              </button>
            )}
            {kind === "deEss" && (
              <button
                type="button"
                aria-pressed={listen}
                disabled={!c.deEss || c.bypass}
                onClick={() => setListen(!listen)}
              >
                {label("listen")}
              </button>
            )}
          </div>
          <Effects {...props} perspective={perspective} />
        </fieldset>
      </div>
    </dialog>
  );
  return popup ? createPortal(panel, popup.view.document.body) : panel;
}
