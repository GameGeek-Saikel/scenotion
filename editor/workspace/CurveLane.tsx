/** @jsxImportSource preact */
import { timeSign, timeX, dragTime } from "./timeAxis";
import { signal } from "@preact/signals";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { useApplication, usePreviewSettings } from "@scenotion/ui";
import { Spline, X } from "lucide-preact";
import { defaults, limits, parameters, type Keyframe, type Parameter, type VideoClip } from "../../src/narration/video";
import { t } from "../i18n/messages";
import { state, trackLocked } from "../narration/studio";
import { runCommand } from "../plugins/extensions";
import { clipClock, curvePoint, keyFrame, moveCurveKeys, replaceCurve } from "./curveEdit";
import { locked, timecode } from "./shared";
import { useSequence } from "./sequence";
import { trackGesture } from "./TrackGesture";
import { toggleCurves } from "./TimelineDisplay";

const selected = signal<Parameter>("zoom");
const label = (field: Parameter) => t(field === "zoom" ? "scaleAll" : field);

export function CurveHeader({ clip }: { clip: VideoClip }) {
  return <div class="curve-header">
    <div><Spline />{t("showCurves")}
      <button class="icon" title={t("close")} onClick={() => runCommand("curves", toggleCurves)}><X /></button>
    </div>
    <select value={selected.value} aria-label={t("curveField")}
      onChange={e => { selected.value = e.currentTarget.value as Parameter; }}>
      {parameters.map(field => <option key={field} value={field}>
        {label(field)}{clip.keys?.[field]?.length ? " ◆" : ""}
      </option>)}
    </select>
  </div>;
}

function pathFor(keys: Keyframe[], x: (source: number) => number, y: (value: number) => number, initial: number) {
  let path = "M0 " + y(keys[0]?.value ?? initial);
  for (let i = 0; i < keys.length; i++) {
    const point = keys[i], prev = keys[i - 1];
    const right = x(point.time), top = y(point.value);
    if (prev?.ease === "hold") path += "H" + right + "V" + top;
    else if (prev?.ease === "smooth") {
      const left = x(prev.time), third = (right - left) / 3;
      path += `C${left + third} ${y(prev.value)} ${right - third} ${top} ${right} ${top}`;
    } else path += "L" + right + " " + top;
  }
  return path + "H100";
}

export function CurveLane({ clip, zoom, language }: { clip: VideoClip; zoom: number; language: string }) {
  const { player } = useApplication();
  const { fps } = usePreviewSettings();
  const { items, sourceClock, outputClock, update } = useSequence(clip.lane ?? 0, language);
  const item = items.find(i => i.clip.id === clip.id);
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ index: number; keys: Keyframe[] }>();
  const [group, setGroup] = useState(new Set<number>());
  const [box, setBox] = useState<{ insetInlineStart: number; top: number; width: number; height: number }>();
  const field = selected.value;
  const keys = clip.keys?.[field] ?? [];
  const value = clip.transform?.[field] ?? defaults[field];
  useLayoutEffect(() => {
    setGroup(new Set());
    setDrag(undefined);
    setBox(undefined);
  }, [clip.id, clip.in, clip.out, language, field, keys.length]);
  useLayoutEffect(() => {
    const row = ref.current;
    const group = row?.parentElement;
    if (!row || !group) return;
    const rect = row.getBoundingClientRect(), bounds = group.getBoundingClientRect();
    if (rect.bottom > bounds.bottom) group.scrollTop += rect.bottom - bounds.bottom;
    if (rect.top < bounds.top) group.scrollTop -= bounds.top - rect.top;
  }, [clip.id]);
  if (!item) return null;
  const { start, end } = item;
  const width = end - start;
  const clock = clipClock(clip, start, end, fps, sourceClock, outputClock);
  const visible = keys.filter(k => k.time >= clip.in && k.time <= clip.out);
  const values = visible.length ? visible.map(k => k.value) : [value];
  const [min, max] = limits(field);
  const lowest = Math.min(...values), highest = Math.max(...values);
  const pad = Math.max(10, (highest - lowest) / 4);
  const low = Math.max(min, lowest - pad), high = Math.min(max, highest + pad);
  const x = (time: number) => 100 * (clock.toOutput(time) - start) / width;
  const y = (v: number) => 90 - (v - low) / (high - low) * 80;
  const current = drag?.keys ?? keys;
  const disabled = locked() || trackLocked("video", clip.lane);
  const save = (next: Keyframe[], fallback = value) => update(replaceCurve(clip, field, next, fallback));
  function point(index: number, time: number, nextValue: number) {
    return curvePoint(clock, field, keys, index, time, nextValue);
  }
  function seek(key: Keyframe) {
    player.togglePlayback(false);
    player.requestSeek(keyFrame(clock, key.time));
  }
  function marquee(e: PointerEvent) {
    if (disabled || e.button !== 0 || e.target !== e.currentTarget) return;
    const field = e.currentTarget as HTMLElement;
    const bounds = field.getBoundingClientRect();
    const x0 = timeX(e.clientX, bounds), y0 = e.clientY - bounds.top;
    const previous = group;
    const revision = state.peek()?.revision;
    trackGesture(e, pointer => {
      const rect = field.getBoundingClientRect();
      const x1 = Math.max(0, Math.min(rect.width, timeX(pointer.clientX, rect)));
      const y1 = Math.max(0, Math.min(rect.height, pointer.clientY - rect.top));
      const left = Math.min(x0, x1), top = Math.min(y0, y1);
      const width = Math.abs(x1 - x0), height = Math.abs(y1 - y0);
      const next = new Set<number>();
      keys.forEach((key, index) => {
        const px = x(key.time) * rect.width / 100, py = y(key.value) * rect.height / 100;
        if (key.time >= clip.in && key.time <= clip.out &&
          left <= px && px <= left + width && top <= py && py <= top + height) next.add(index);
      });
      setGroup(next);
      setBox({ insetInlineStart: left, top, width, height });
    }, cancelled => {
      setBox(undefined);
      if (cancelled) setGroup(previous);
    }, (_, dragged) => {
      if (!dragged || state.peek()?.revision !== revision) setGroup(new Set());
    }, { marquee: true, waitForDrag: true });
  }
  function begin(e: PointerEvent, index: number) {
    e.stopPropagation();
    if (e.button !== 0 || disabled) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.focus({ preventScroll: true });
    player.togglePlayback(false);
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(group);
      if (!next.delete(index)) next.add(index);
      setGroup(next);
      return;
    }
    const multiple = group.has(index) && group.size > 1;
    if (!multiple) setGroup(new Set([index]));
    const scroll = handle.closest<HTMLElement>(".scroll")!;
    const origin = dragTime(e.clientX, scroll);
    const height = handle.parentElement!.clientHeight;
    const before = keys[index];
    const revision = state.peek()?.revision;
    let next = keys;
    trackGesture(e, pointer => {
      const dx = dragTime(pointer.clientX, scroll) - origin;
      const dy = pointer.clientY - e.clientY;
      const target = clock.toOutput(before.time) + dx / zoom;
      if (Math.abs(dx) < 2 && (multiple || Math.abs(dy) < 2)) next = keys;
      else if (multiple) next = moveCurveKeys(clock, keys, group, index, target);
      else {
        const key = point(index, target, before.value - (pointer.shiftKey ? 0 : dy * (high - low) / (height * 0.8)));
        next = keys.map((k, i) => i === index ? key : k);
      }
      setDrag({ index, keys: next });
    }, () => setDrag(undefined), () => {
      if (state.peek()?.revision !== revision || selected.peek() !== field || !handle.isConnected) return;
      if (next[index].time !== before.time || next[index].value !== before.value)
        runCommand("curve.move", () => save(next));
      else seek(before);
    });
  }
  return <div class="curve-row" ref={ref} onPointerDown={e => e.stopPropagation()}>
    <div class="curve-field" style={{ insetInlineStart: start * zoom + "px", width: width * zoom + "px" }}
      title={t("curveHint")} onPointerDown={marquee} onDblClick={e => {
        if (disabled || e.target !== e.currentTarget) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const pos = start + (timeX(e.clientX, rect)) / zoom;
        const level = low + (0.9 - (e.clientY - rect.top) / rect.height) * (high - low) / 0.8;
        const added = point(-1, pos, level);
        if (keys.some(k => Math.abs(clock.toOutput(k.time) - clock.toOutput(added.time)) * fps < 0.5)) return;
        player.togglePlayback(false);
        runCommand("curve.add", () => save([...keys, added].sort((a, b) => a.time - b.time)));
      }}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path vector-effect="non-scaling-stroke" d={pathFor(current, x, y, value)} />
      </svg>
      {current.map((key, index) => {
        if (key.time < clip.in || key.time > clip.out) return null;
        const title = timecode(Math.round(clock.toOutput(key.time) * fps), fps) + " · " + key.value;
        return <button key={index} class="curve-point" aria-label={label(field) + " · " + title} disabled={disabled}
          style={{ insetInlineStart: x(key.time) + "%", top: y(key.value) + "%" }}
          title={title + " · " + t(key.ease)} data-drag={drag?.index === index} aria-pressed={group.has(index)}
          onPointerDown={event => begin(event, index)}
          onKeyDown={e => {
            if (e.ctrlKey || e.altKey || e.metaKey || disabled) return;
            if (e.key === "Enter") { e.preventDefault(); seek(key); return; }
            if (e.key === "Delete" || e.key === "Backspace") {
              e.preventDefault();
              if (!e.repeat) runCommand("curve.delete", () => save(keys.filter((_, i) => i !== index), key.value));
              return;
            }
            if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
            e.preventDefault();
            const dx = timeSign() * (Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft"));
            const dy = Number(e.key === "ArrowUp") - Number(e.key === "ArrowDown");
            if (group.size > 1 && group.has(index)) {
              if (dx) {
                const next = moveCurveKeys(clock, keys, group, index, clock.toOutput(key.time) + dx / fps);
                if (next !== keys) runCommand("curve.move", () => save(next));
              }
              return;
            }
            const next = point(index, clock.toOutput(key.time) + dx / fps, key.value + dy);
            runCommand("curve.move", () => save(keys.map((k, i) => i === index ? next : k)));
          }} />;
      })}
      {box && <span class="curve-selection" style={box} />}
      {drag && current[drag.index] && <output>
        {timecode(Math.round(clock.toOutput(current[drag.index].time) * fps), fps)} · {current[drag.index].value}
      </output>}
    </div>
  </div>;
}
