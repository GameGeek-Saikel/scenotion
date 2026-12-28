/** @jsxImportSource preact */
import { batch, signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { ArrowLeftRight, Columns2, Languages, GripVertical, Link2, Link2Off, Pencil, SquareSplitHorizontal, Volume2, X } from "lucide-preact";
import { align, comparison, independent, linkEdits, selectedPair, temporarySolo, type Pair } from "../narration/compare";
import { languageName } from "../../src/narration/model";
import { alignTimelines } from "../../src/narration/comparison";
import { setVideoLocale } from "../i18n";
import { t } from "../i18n/messages";
import { locale, seekAfterEdit, state } from "../narration/studio";
import { editorHost } from "../plugins/extensions";
import { availableLanguages } from "../plugins/state";
import { locked } from "./shared";
import "./comparison.css";

export { align, comparison };
const mode = signal<"pair" | "wipe">("pair");
const divider = signal(50);

export function focusLanguage(tag: string) {
  const current = locale.peek();
  if (current === tag) return true;
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
  if (locked()) return false;
  const { player } = editorHost();
  const tracks = state.peek()!.tracks;
  const sync = comparison.peek()?.includes(tag) ? align.peek() :
    tracks[current] && tracks[tag] && alignTimelines(tracks[current], tracks[tag]);
  const at = sync?.(current, player.status.time);
  setVideoLocale(tag);
  if (locale.peek() !== tag) return false;
  if (at !== undefined) seekAfterEdit(at);
  return true;
}

export function toggleComparison() {
  const language = locale.peek();
  const settings = state.peek()?.script.settings;
  const languages = availableLanguages(settings);
  const source = settings?.sourceLanguage ?? languages[0];
  const other = source === language ? languages.find(tag => tag !== language) : source;
  selectedPair.value = comparison.peek() || !other ? undefined : [language, other];
  linkEdits.value = true;
}

export function CompareControls({ coverSource }: { coverSource?: string }) {
  const pair = comparison.value;
  useEffect(() => {
    if (!pair) return;
    const update = (e: KeyboardEvent | PointerEvent) => temporarySolo.value = (e.ctrlKey || e.metaKey) && e.shiftKey;
    const clear = () => temporarySolo.value = false;
    window.addEventListener("keydown", update, true);
    window.addEventListener("keyup", update, true);
    window.addEventListener("pointerdown", update, true);
    window.addEventListener("blur", clear);
    return () => {
      clear();
      window.removeEventListener("keydown", update, true);
      window.removeEventListener("keyup", update, true);
      window.removeEventListener("pointerdown", update, true);
      window.removeEventListener("blur", clear);
    };
  }, [pair]);
  const available = availableLanguages(state.value?.script.settings);
  if (!pair) return <label class="video-language">
    <Languages aria-hidden="true" />
    <select title={t("videoLanguage")} disabled={locked()} value={locale.value}
      name={coverSource ? "cover-language" : "video-language"} aria-label={t("videoLanguage")}
      onChange={e => e.currentTarget.value === "compare" ? toggleComparison() : setVideoLocale(e.currentTarget.value)}>
      {available.map(code => <option key={code} value={code}>
        {languageName(code)}{code === coverSource ? " · " + t("cvSource") : ""}
      </option>)}
      {available.length > 1 && <option value="compare">{t("compareLanguages")}…</option>}
    </select>
  </label>;
  const label = t("compareExit");
  return <div class="compare-controls">
      <button class="icon" type="button" title={t("comparePair")} aria-label={t("comparePair")}
        aria-pressed={mode.value === "pair"} onClick={() => mode.value = "pair"}><Columns2 /></button>
      <button class="icon" type="button" title={t("compareWipe")} aria-label={t("compareWipe")}
        aria-pressed={mode.value === "wipe"} onClick={() => mode.value = "wipe"}><SquareSplitHorizontal /></button>
      <button class="compare-link" type="button" title={t("compareLinkHint")} aria-label={t("compareLink")}
        aria-pressed={!independent.value} disabled={locked()} onClick={() => linkEdits.value = !linkEdits.peek()}>
        {independent.value ? <Link2Off /> : <Link2 />}<span>{t(independent.value ? "compareSolo" : "compareLink")}</span>
      </button>
    <button type="button" class="compare-toggle" disabled={locked()} title={label}
      aria-label={label} aria-pressed={!!pair} onClick={toggleComparison}>
      <X /><span>{t("compareClose")}</span>
    </button>
  </div>;
}

function CompareBar({ pair, cover }: { pair: Pair; cover: boolean }) {
  const available = availableLanguages(state.value?.script.settings);
  const active = locale.value;
  const swap = () => selectedPair.value = [pair[1], pair[0]];
  function replace(index: number, tag: string) {
    if (pair.includes(tag)) return;
    const next: Pair = [...pair];
    next[index] = tag;
    batch(() => {
      if (pair[index] !== active || focusLanguage(tag)) selectedPair.value = next;
    });
  }
  return <div class="compare-bar" role="group" aria-label={t("compareLanguages")}>
    {pair.map((tag, i) => {
      const on = tag === active;
      const label = languageName(tag) + " · " + t(cover ? "compareEdit" : "compareListen");
      return <div class="compare-language" key={i} data-active={on}>
        <select value={tag} name={i ? "compare-right" : "compare-left"}
          aria-label={t(i ? "compareRight" : "compareLeft")} disabled={locked()}
          onChange={e => replace(i, e.currentTarget.value)}>
          {available.map(code => <option key={code} value={code} disabled={code === pair[1 - i]}>
            {languageName(code)} · {code}
          </option>)}
        </select>
        <button type="button" class="compare-focus" aria-pressed={on} title={label} aria-label={label}
          disabled={locked()} onClick={() => focusLanguage(tag)}>
          {on && !cover ? <Volume2 /> : <Pencil />}<span>{t(on ? "compareEditing" : "compareEdit")}</span>
        </button>
      </div>;
    })}
    <button type="button" class="compare-swap icon" title={t("compareSwap")} aria-label={t("compareSwap")}
      disabled={locked()} onClick={swap}><ArrowLeftRight /></button>
  </div>;
}

function WipeHandle() {
  const move = (value: number) => divider.value = Math.max(2, Math.min(98, value));
  return <div class="compare-handle" role="slider" tabIndex={0} aria-label={t("compareDivider")}
    aria-valuemin={2} aria-valuemax={98} aria-valuenow={Math.round(divider.value)}
    onDblClick={() => move(50)}
    onKeyDown={e => {
      if (e.key === "Home") move(2);
      else if (e.key === "End") move(98);
      else if (e.key === "ArrowLeft" || e.key === "ArrowRight")
        move(divider.peek() + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 10 : 1));
      else return;
      e.preventDefault();
      e.stopPropagation();
    }}
    onPointerDown={e => {
      if (e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      const el = e.currentTarget, rect = el.parentElement!.getBoundingClientRect();
      const start = divider.peek();
      el.setPointerCapture(e.pointerId);
      el.onpointermove = event => move(start + 100 * (event.clientX - e.clientX) / rect.width);
      el.onpointercancel = () => move(start);
      el.onlostpointercapture = () => { el.onpointermove = el.onpointercancel = null; };
    }}><GripVertical /></div>;
}

export function CompareView({ children, cover = false }: {
  children: (tag: string, active: boolean) => ComponentChildren;
  cover?: boolean;
}) {
  const pair = comparison.value, active = locale.value;
  const other = pair?.find(tag => tag !== active);
  const display = pair ? mode.value : "single";
  return <>
    {pair && <CompareBar pair={pair} cover={cover} />}
    <div class="compare-view" data-mode={display}
      style={display === "wipe" ? { "--wipe": divider.value + "%" } : undefined}>
      {(other ? [active, other] : [active]).map(tag => (
        <div class="compare-surface" key={cover ? tag : tag === active ? "primary" : "peer"}
          data-language={tag} data-active={tag === active} data-side={pair?.[1] === tag ? "right" : "left"}
          onPointerDownCapture={e => {
            if (!focusLanguage(tag)) e.stopPropagation();
          }}
          onDropCapture={e => {
            if (!focusLanguage(tag)) { e.preventDefault(); e.stopPropagation(); }
          }}>
          {children(tag, tag === active)}
        </div>
      ))}
      {display === "wipe" && <WipeHandle />}
    </div>
  </>;
}
