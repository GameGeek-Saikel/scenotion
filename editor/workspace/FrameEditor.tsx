/** @jsxImportSource preact */
import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import {
  useApplication,
  useCurrentFrame,
  usePlayerState,
  usePreviewSettings,
} from "@scenotion/ui";
import {
  Crop,
  ZoomIn,
  WandSparkles,
  Sun,
  Contrast,
  Droplet,
  Blend,
  ArrowLeftRight,
  MoveHorizontal,
  MoveVertical,
  Scaling,
  RotateCw,
  RotateCcw,
  PanelLeft,
  PanelRight,
  PanelTop,
  PanelBottom,
} from "lucide-preact";
import { useViewSize } from "./ViewZoom";
import { Dropdown } from "./Controls";
import { t } from "../i18n/messages";
import { geometry, alignment, type Guides } from "./alignment";
import { pictureLayers, previewDraft } from "../narration/sources";
import { state, current, trackLocked, action, edit } from "../narration/studio";
import { runtime } from "../plugins/state";
import { setVideoTransform, type VideoTarget } from "../../src/narration/videoTracks";
import {
  transformAt,
  zoomFactor,
  defaults,
  limits,
  type Parameter,
  type Transform,
  type VideoClip,
} from "../../src/narration/video";
import { snapping, locked, selectedVideo, inspectorLane, panel } from "./shared";
import { useSequence } from "./sequence";
import { Numeric } from "./ClipEditor";
import { CompareView } from "./Comparison";

type Field = [Parameter, typeof Scaling, Parameter?];
const transformFields: Field[] = [
  ["zoom", Scaling],
  ["x", MoveHorizontal],
  ["y", MoveVertical],
  ["rotate", RotateCw],
];
const cropFields: Field[] = [
  ["cropLeft", PanelLeft, "cropRight"],
  ["cropRight", PanelRight, "cropLeft"],
  ["cropTop", PanelTop, "cropBottom"],
  ["cropBottom", PanelBottom, "cropTop"],
];

function TransformIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <rect
        x="3"
        y="5"
        width="18"
        height="14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      {[1, 19].map((x) =>
        [3, 17].map((y) => <rect key={x + "-" + y} x={x} y={y} width="4" height="4" />),
      )}
    </svg>
  );
}
const tools = {
  move: [TransformIcon, "frameTransform"],
  crop: [Crop, "crop"],
  zoom: [ZoomIn, "dynamicZoom"],
  effects: [WandSparkles, "quickEffects"],
} as const;
const effectFields: Field[] = [
  ["brightness", Sun],
  ["contrast", Contrast],
  ["saturation", Droplet],
  ["blur", Blend],
];
const frameMode = signal<keyof typeof tools>("move");
const frameEnabled = signal(false);

function videoTrackSelection() {
  if (panel.value !== "videoTrack") return;
  const track = current();
  const plugin = runtime.videoTracks;
  const lane = inspectorLane.value;
  if (!plugin || !track || lane >= track.videoCount) return;
  const target: VideoTarget = lane < 0 ? "master" : lane;
  return { plugin, lane, target, track };
}

export function FrameMenu() {
  const selection = videoTrackSelection();
  const mode = selection ? "move" : frameMode.value;
  const enabled = frameEnabled.value;
  const [Icon, key] = tools[mode];
  const name = t(key);
  return (
    <div class="frame-tools" role="group" aria-label={t("frameTools")}>
      <button
        class="icon"
        aria-pressed={enabled}
        aria-label={name}
        title={enabled ? t("hideHandles") + " · " + name : name}
        onClick={() => (frameEnabled.value = !enabled)}
      >
        <Icon />
      </button>
      <Dropdown name="choose-tool" label={t("frameTools")} disabled={!!selection}>
        {Object.entries(tools).map(([id, [ToolIcon, label]]) => (
          <button
            key={id}
            data-tool={id}
            aria-pressed={id === mode}
            onClick={() => {
              frameMode.value = id as keyof typeof tools;
              frameEnabled.value = true;
            }}
          >
            <ToolIcon />
            {t(label)}
          </button>
        ))}
      </Dropdown>
    </div>
  );
}

function transformClip(
  clip: VideoClip,
  time: number,
  tolerance: number,
  patch: Partial<Transform>,
) {
  const transform = { ...clip.transform },
    keys = { ...clip.keys };
  for (const key of Object.keys(patch) as Parameter[]) {
    const [lo, hi] = limits(key);
    const value = Math.max(lo, Math.min(hi, patch[key]!));
    const curve = keys[key];
    if (!curve?.length) transform[key] = value;
    else {
      const old = curve.find((p) => Math.abs(p.time - time) < tolerance);
      const point = old ? { ...old, value } : { time, value, ease: "linear" as const };
      keys[key] = [...curve.filter((k) => k !== old), point].sort((a, b) => a.time - b.time);
    }
  }
  return { ...clip, transform, keys };
}

export function FrameEditor({ children, peer }: { children: ComponentChildren; peer(tag: string): ComponentChildren }) {
  const {ref,box,w,h,selected,style} = useViewSize();
  const [guides, setGuides] = useState<Guides>({});
  const track = current();
  const selection = videoTrackSelection();
  const mode = frameEnabled.value && (selection ? "move" : frameMode.value);
  const crop = mode === "crop";
  const settings = track?.settings;
  const { player } = useApplication();
  const frame = useCurrentFrame();
  const { fps } = usePreviewSettings();
  const { paused } = usePlayerState();
  const visible = track
    ?.video?.filter((i) => !i.hidden && (!i.clip.graphic || i.clip.graphic.text[track.locale]) &&
      frame / fps >= i.start - 1e-8 && frame / fps < i.end - 1e-8)
    .sort((a, b) => (b.clip.lane ?? 0) - (a.clip.lane ?? 0));
  const target = visible?.find((i) => i.clip.id === selectedVideo.value) ?? visible?.[0];
  const { items, select, update, sourceClock } = useSequence(target?.clip.lane ?? 0);
  const item = visible
    ? target
    : items.find((i) => frame / fps >= i.start - 1e-8 && frame / fps < i.end - 1e-8);
  const time = item
    ? item.clip.in + (sourceClock(frame / fps) - sourceClock(item.start)) * item.clip.speed
    : 0;
  const transform = selection?.plugin.read(selection.track, selection.target);
  const values = selection ? { ...defaults, ...transform }
    : item ? transformAt(previewDraft.value ?? item.clip, time) : defaults;
  const fields = crop ? cropFields : mode === "effects" ? effectFields : transformFields;
  const zoom = item?.clip.dynamicZoom;
  const from = zoom?.from ?? 100,
    to = zoom?.to ?? 125;
  function setDynamic(start?: number, end?: number) {
    if (!item || disabled) return;
    select(item.clip.id, false);
    update({
      ...item.clip,
      dynamicZoom:
        start === undefined || end === undefined
          ? undefined
          : {
              from: start,
              to: end,
              start: zoom?.start ?? item.clip.in,
              end: zoom?.end ?? item.clip.out,
            },
    });
  }
  const disabled = !paused || locked() || (selection
    ? trackLocked("video", selection.lane) : !item || trackLocked("video", item.clip.lane ?? 0));
  function change(patch: Partial<Transform>) {
    if (disabled) return;
    if (selection) {
      void action(() => edit(script => setVideoTransform(script, selection.target, patch)));
      return;
    }
    if (!item) return;
    select(item.clip.id, false);
    update(transformClip(item.clip, time, (0.5 * item.clip.speed) / fps + 1e-6, patch));
  }
  function resetFields() {
    const patch: Partial<Transform> = {};
    for (const [key] of fields) patch[key] = defaults[key];
    change(patch);
  }
  function handles() {
    if ((!crop && mode !== "move") || !w || !h || disabled) return null;
    const clip = selection ? undefined : item?.clip;
    function parentMatrix(target: VideoTarget) {
      const plugin = runtime.videoTracks;
      if (!track || !plugin) return;
      const settings = plugin.read(track, target);
      return settings && plugin.matrix(settings, w, h);
    }
    const bus = parentMatrix("master");
    function bounds(source: string, transform: Transform, lane: number) {
      const row = parentMatrix(lane);
      const parent = row && bus ? bus.multiply(row) : row ?? bus;
      return geometry(box, w, h, transform, state.value!.videos.find(v => v.file === source), settings?.fit, parent);
    }
    const active = clip
      ? bounds(clip.source, { ...values, zoom: values.zoom * zoomFactor(clip, time) }, clip.lane ?? 0)
      : geometry(box, w, h, values, undefined, undefined, selection?.target === "master" ? undefined : bus);
    const { iw, ih, cx, cy, matrix, left, top } = active;
    function begin(e: PointerEvent, edge: string) {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const handle = e.currentTarget as HTMLElement;
      handle.setPointerCapture(e.pointerId);
      if (clip) select(clip.id);
      const rect = ref.current!.getBoundingClientRect();
      const distance = (p: PointerEvent) =>
        Math.hypot(p.clientX - rect.left - cx, p.clientY - rect.top - cy);
      const initial = Math.max(1, distance(e));
      const targets = {
        x: [(box.width - w) / 2, box.width / 2, (box.width + w) / 2],
        y: [(box.height - h) / 2, box.height / 2, (box.height + h) / 2],
      };
      if (track && selection?.target !== "master")
        for (const layer of pictureLayers(track, frame / fps, fps)) {
          if (selection ? layer.lane === selection.target : layer.clip.id === clip?.id) continue;
          const { anchors } = bounds(layer.clip.source, layer.transform, layer.lane);
          if (
            anchors.x[0] > targets.x[2] ||
            anchors.x[2] < targets.x[0] ||
            anchors.y[0] > targets.y[2] ||
            anchors.y[2] < targets.y[0]
          )
            continue;
          for (const axis of ["x", "y"] as const)
            targets[axis].push(
              ...anchors[axis].filter(
                (value) => value >= targets[axis][0] && value <= targets[axis][2],
              ),
            );
        }
      let last = e;
      function move(p: PointerEvent, altKey: boolean) {
        last = p;
        const snap = alignment(active, targets, snapping.peek() && !altKey);
        const dx = p.clientX - e.clientX,
          dy = p.clientY - e.clientY;
        let patch: Partial<Transform>;
        if (!edge) {
          const local = active.origin.inverse().transformPoint({ x: snap.shift("x", dx), y: snap.shift("y", dy), w: 0 });
          patch = {
            x: values.x + (100 * local.x) / w,
            y: values.y + (100 * local.y) / h,
          };
        } else if (!crop) patch = { zoom: values.zoom * snap.scale(distance(p) / initial) };
        else {
          const local = snap.crop(edge, dx, dy);
          const x = (100 * local.x) / iw,
            y = (100 * local.y) / ih;
          patch = {};
          if (edge.includes("l"))
            patch.cropLeft = Math.min(99 - values.cropRight, values.cropLeft + x);
          if (edge.includes("r"))
            patch.cropRight = Math.min(99 - values.cropLeft, values.cropRight - x);
          if (edge.includes("t"))
            patch.cropTop = Math.min(99 - values.cropBottom, values.cropTop + y);
          if (edge.includes("b"))
            patch.cropBottom = Math.min(99 - values.cropTop, values.cropBottom - y);
        }
        setGuides(snap.guides);
        if (selection) {
          const next = { ...transform };
          for (const key of ["x", "y", "zoom"] as const) {
            const [min, max] = limits(key);
            if (patch[key] !== undefined) next[key] = Math.max(min, Math.min(max, patch[key]));
          }
          selection.plugin.draft.value = { target: selection.target, transform: next };
        } else if (clip) previewDraft.value = transformClip(clip, time, (0.5 * clip.speed) / fps + 1e-6, patch);
        player.requestRender();
      }
      handle.onpointermove = (p) => move(p, p.altKey);
      const modifier = (key: KeyboardEvent) => {
        if (key.key === "Alt" && last !== e) move(last, key.altKey);
        if (key.key === "Escape") clear();
      };
      function clear() {
        window.removeEventListener("keydown", modifier);
        window.removeEventListener("keyup", modifier);
        window.removeEventListener("blur", clear);
        setGuides({});
        handle.onpointermove = handle.onpointerup = handle.onlostpointercapture = handle.onpointercancel = null;
        if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
        if (selection) selection.plugin.draft.value = null;
        else previewDraft.value = null;
        player.requestRender();
      }
      window.addEventListener("keydown", modifier);
      window.addEventListener("keyup", modifier);
      window.addEventListener("blur", clear);
      handle.onlostpointercapture = handle.onpointercancel = clear;
      handle.onpointerup = () => {
        const draft = selection?.plugin.draft.peek();
        const clipDraft = previewDraft.peek();
        clear();
        if (selection) {
          if (draft?.target === selection.target) change(draft.transform);
        } else if (clipDraft) update(clipDraft);
      };
    }
    const matrixStyle = matrix.translate(left, top).toString();
    return (
      <div
        class={"frame-box" + (crop ? " crop" : "")}
        data-active={!!selection || selectedVideo.value === clip?.id}
        style={{
          transform: matrixStyle,
          width: (iw * (100 - values.cropLeft - values.cropRight)) / 100,
          height: (ih * (100 - values.cropTop - values.cropBottom)) / 100,
        }}
        onPointerDown={(e) => begin(e, "")}
      >
        {(crop ? ["tl", "tr", "bl", "br", "l", "r", "t", "b"] : ["tl", "tr", "bl", "br"]).map(
          (edge) => (
            <i
              key={edge}
              data-edge={edge}
              title={t(crop ? "crop" : "scaleAll")}
              style={{
                left: edge.includes("l") ? "0%" : edge.includes("r") ? "100%" : "50%",
                top: edge.includes("t") ? "0%" : edge.includes("b") ? "100%" : "50%",
              }}
              onPointerDown={(e) => begin(e, edge)}
            />
          ),
        )}
      </div>
    );
  }
  return (
    <>
      <CompareView>{(tag, active) => active ? <div
        ref={ref}
        class="stage"
        data-view-scale={selected}
        style={style}
      >
        {children}
        <div class="frame-editor">
          {(settings?.grid || settings?.guides) && (
            <div
              class="view-guides"
              style={{ width: w, height: h }}
              data-grid={settings.grid}
              data-safe={settings.guides}
            />
          )}
          {handles()}
          {guides.x !== undefined && <div class="snap-x" style={{ left: guides.x }} />}
          {guides.y !== undefined && <div class="snap-y" style={{ top: guides.y }} />}
        </div>
      </div> : <div class="stage" data-view-scale={selected} style={style}>{peer(tag)}</div>}</CompareView>
      {mode && (
        <div class="frame-bar">
          {mode === "zoom" ? (
            <div class="row frame-params zoom-params" key={item?.clip.id}>
              <label>
                {t("zoomFrom")}
                <Numeric
                  name="zoomFrom"
                  value={from}
                  min={10}
                  max={500}
                  disabled={disabled}
                  change={(n) => setDynamic(n, to)}
                />
              </label>
              <button
                class="icon"
                disabled={disabled}
                title={t("swapZoom")}
                onClick={() => setDynamic(to, from)}
              >
                <ArrowLeftRight />
              </button>
              <label>
                {t("zoomTo")}
                <Numeric
                  name="zoomTo"
                  value={to}
                  min={10}
                  max={500}
                  disabled={disabled}
                  change={(n) => setDynamic(from, n)}
                />
              </label>
              {zoom ? (
                <button
                  class="icon"
                  disabled={disabled}
                  title={t("clearZoom")}
                  onClick={() => setDynamic()}
                >
                  <RotateCcw />
                </button>
              ) : (
                <button class="apply-zoom" disabled={disabled} onClick={() => setDynamic(from, to)}>
                  {t("enableZoom")}
                </button>
              )}
            </div>
          ) : (
            <div class="row frame-params" key={selection?.target ?? item?.clip.id}>
              {fields.map(([key, Icon, opposite]) => {
                const [min, max] = limits(key);
                return (
                  <label key={key} title={t(key === "zoom" ? "scaleAll" : key)}>
                    <Icon />
                    <Numeric
                      name={key}
                      value={values[key]}
                      disabled={disabled}
                      min={min}
                      max={opposite ? 99 - values[opposite] : max}
                      change={(value) => change({ [key]: value })}
                    />
                  </label>
                );
              })}
              <button
                class="icon"
                disabled={disabled}
                title={t("resetFrameFields")}
                onClick={resetFields}
              >
                <RotateCcw />
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
