/** @jsxImportSource preact */
import type { ComponentChildren, TargetedPointerEvent, TargetedEvent } from "preact";
import { useRef, useState } from "preact/hooks";
import { RotateCcw } from "lucide-preact";
import { t } from "../../../../editor/i18n/messages";
import type { ColorNode, Triple } from "../../../../src/narration/grading";

export type Change<T> = (value: T, preview?: boolean) => void;
export type ToolProps = { node: ColorNode; patch: Change<ColorNode> };
export type PickRequest = { mode: "auto" } | {
  mode: "white" | "key" | "add" | "subtract" | "curve";
  accept(color: Triple, event: MouseEvent): void;
};
export type PickProps = { picking?: PickRequest; pick(request?: PickRequest): void };
export const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));

export function Icon({ label, active, children, onClick, disabled, name }: {
  label: string; active?: boolean; children: ComponentChildren;
  onClick: () => void; disabled?: boolean; name?: string;
}) {
  return <button type="button" name={name} class="icon" title={label} aria-label={label}
    aria-pressed={active} onClick={onClick} disabled={disabled}>{children}</button>;
}

export function drag(e: TargetedPointerEvent<HTMLElement | SVGSVGElement>,
  update: (event: PointerEvent, preview: boolean) => void, immediate = true) {
  const el = e.currentTarget;
  if (e.button || el.closest("fieldset:disabled")) return;
  el.setPointerCapture(e.pointerId);
  let moved = immediate;
  if (immediate) {
    e.preventDefault();
    update(e, true);
  }
  const move = (event: PointerEvent) => {
    if (event.pointerId !== e.pointerId) return;
    if (Math.abs(event.clientX - e.clientX) + Math.abs(event.clientY - e.clientY) > 2) moved = true;
    if (moved) update(event, true);
  };
  const end = (event: PointerEvent) => {
    if (event.pointerId !== e.pointerId) return;
    el.removeEventListener("pointermove", move as EventListener);
    el.removeEventListener("pointerup", end as EventListener);
    el.removeEventListener("pointercancel", end as EventListener);
    if (moved) update(event, false);
  };
  el.addEventListener("pointermove", move as EventListener);
  el.addEventListener("pointerup", end as EventListener);
  el.addEventListener("pointercancel", end as EventListener);
}

type NumberProps = {
  name: string; label: string; value: number; min: number; max: number;
  step?: number; change: Change<number>; initial?: number;
};

export function NumberBox({ name, label, value, min, max, step = 1, change, initial }: NumberProps) {
  const [text, setText] = useState<string>();
  const start = useRef(value);
  const digits = Math.max(0, Math.round(-Math.log10(step)));
  const bounded = (v: number) => clamp(+(Math.round(v / step) * step).toFixed(digits), min, max);
  return <input name={name} type="number" min={min} max={max} step={step}
    aria-label={label} title={label + " · " + t("cgDrag")}
    value={text ?? value.toFixed(digits)}
    onFocus={e => { start.current = value; e.currentTarget.select(); }}
    onPointerDown={e => {
      if (document.activeElement === e.currentTarget) return;
      const el = e.currentTarget;
      drag(e, (p, preview) => {
        const rate = Math.max(step, (max - min) / 400);
        const next = bounded(value + (p.clientX - e.clientX) * rate * (p.shiftKey ? .2 : 1));
        if (!preview) { start.current = next; el.blur(); }
        change(next, preview);
      }, false);
    }}
    onDblClick={e => {
      if (initial === undefined) return;
      setText(undefined);
      e.currentTarget.blur();
      change(initial);
    }}
    onInput={e => {
      setText(e.currentTarget.value);
      if (Number.isFinite(e.currentTarget.valueAsNumber)) change(bounded(e.currentTarget.valueAsNumber), true);
    }}
    onBlur={e => {
      if (text === undefined) return;
      setText(undefined);
      const n = e.currentTarget.valueAsNumber;
      change(Number.isFinite(n) ? bounded(n) : start.current);
    }}
    onKeyDown={e => {
      if (e.key === "Escape") e.currentTarget.value = String(start.current);
      if (e.key === "Escape" || e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
    }} />;
}

export function Range({ name, label, value, min, max, step = 1, change, initial }: NumberProps) {
  const active = useRef(false);
  const changed = useRef(false);
  const finish = (e: TargetedEvent<HTMLInputElement>) => {
    active.current = false;
    if (changed.current) change(+e.currentTarget.value);
    changed.current = false;
  };
  return <input type="range" name={name + "Range"} aria-label={label} value={value}
    min={min} max={max} step={step} onPointerDown={e => {
      e.currentTarget.setPointerCapture(e.pointerId);
      active.current = true;
    }}
    onInput={e => {
      changed.current = active.current;
      change(+e.currentTarget.value, active.current);
    }}
    onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish} onBlur={finish}
    onDblClick={() => { if (initial !== undefined) change(initial); }} />;
}

export function Slider(props: NumberProps) {
  const { label, value, change, initial } = props;
  return <div class="cg-slider">
    <span title={label}>{label}</span>
    <Range {...props} />
    <NumberBox {...props} />
    {initial !== undefined && <Icon label={t("cgReset") + " · " + label}
      disabled={initial === value} onClick={() => change(initial)}><RotateCcw /></Icon>}
  </div>;
}
