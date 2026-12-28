/** @jsxImportSource preact */
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";
import { bound, coverPresets, round, sizeKey, type LayerKind, type Size } from "../../../../src/narration/cover";
import { t } from "../../../../editor/i18n/messages";
import { ariaKeys, shortcutTitle, type coverKeys } from "../../../../editor/workspace/keymap";

export function toolLabel(tool: string) {
  const key = ("cvTool_" + tool) as keyof typeof coverKeys;
  return shortcutTitle(t(key), key);
}
import { deferRefreshWhile } from "../../../../editor/narration/studio";

export const layerLabel = (kind: LayerKind) => ({ html: "HTML + CSS", svg: "SVG", motion: "Motion Canvas",
  image: t("cvImage"), text: t("cvText"), rect: t("cvRect"), ellipse: t("cvEllipse"),
  group: t("cvGroup"), paint: t("cvPaint") })[kind];

export function sizeLabel(s: Size | typeof coverPresets[number], withDimensions = false) {
  const dimensions = s.w + " × " + s.h;
  if (!("ratio" in s)) return dimensions;
  const names = s.platforms.map(name => name === "Bilibili" ? t("cvBili") : name);
  return [s.ratio, names.join(" / "), withDimensions && dimensions].filter(Boolean).join(" · ");
}
export function sizesOf(outputs: Size[]) {
  return [...coverPresets, ...outputs.filter(s => !coverPresets.some(p => sizeKey(p) === sizeKey(s)))];
}

export function Icon({ label, children, onClick, active, disabled, name, shortcut }: {
  shortcut?: keyof typeof coverKeys;
  label: string; children: ComponentChildren; onClick(): void; active?: boolean; disabled?: boolean; name?: string;
}) {
  return <button class="icon" type="button" title={shortcut ? shortcutTitle(label, shortcut) : label}
    aria-keyshortcuts={shortcut && ariaKeys(shortcut)} aria-label={label} name={name}
    disabled={disabled} aria-pressed={active} onClick={onClick}>{children}</button>;
}

// Fields that commit on blur should only block sync after the user starts typing.
function useInputDraft() {
  const [raw, set] = useState<string>();
  const editing = raw !== undefined;
  useLayoutEffect(() => {
    if (editing) return deferRefreshWhile(() => true);
  }, [editing]);
  return [raw, set] as const;
}

export function Field({ label, name, value, min = -65536, max = 65536, step = 1, change }: {
  label: string; name: string; value: number; min?: number; max?: number; step?: number; change(v: number): void;
}) {
  const [raw, set] = useInputDraft();
  function commit() {
    const v = raw?.trim() && Number.isFinite(Number(raw)) ? bound(Number(raw), min, max) : value;
    if (v !== value) change(v);
    set(undefined);
  }
  return <label class="cv-num">{label}
    <input name={name} aria-label={label} type="number" min={min} max={max} step={step} value={raw ?? String(round(value))}
      onInput={e => set(e.currentTarget.value)} onBlur={commit}
      onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} />
  </label>;
}

export function Range({ label, name, value, min = 0, max = 100, step = 1, change }: {
  label: string; name: string; value: number; min?: number; max?: number; step?: number; change(v: number): void;
}) {
  return <label class="cv-range">{label}
    <input type="range" name={name} min={min} max={max} step={step} value={value}
      onInput={e => change(+e.currentTarget.value)} aria-label={label} />
    <output>{round(value)}</output>
  </label>;
}

export function Color({ label, value, change }: { label: string; value: string; change(v: string): void }) {
  const [raw, set] = useInputDraft();
  return <label class="cv-color">{label}
    <input aria-label={label} type="color" value={value} title={label + " · " + value.toUpperCase()}
      onInput={e => change(e.currentTarget.value)} />
    <input aria-label={label + " HEX"} maxLength={7} value={raw ?? value} spellcheck={false}
      onInput={e => set(e.currentTarget.value)}
      onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
      onBlur={() => {
        if (raw === undefined) return;
        const v = raw.trim().replace(/^#/, "");
        if (/^[0-9a-f]{6}$/i.test(v)) change("#" + v);
        set(undefined);
      }} />
  </label>;
}
