/** @jsxImportSource preact */
import { signal } from "@preact/signals";
import { SlidersHorizontal } from "lucide-preact";
import { t } from "../i18n/messages";
import { progress } from "../narration/studio";
import { selectedVideo } from "./shared";
import { runCommand } from "../plugins/extensions";
import { Dropdown } from "./Controls";
import { keyLabel } from "./keymap";

const storage = "scenotion.timeline.display";
function load() {
  try {
    const data = JSON.parse(localStorage.getItem(storage) ?? "{}");
    return { filmstrip: data.filmstrip !== false, scissors: data.scissors !== false,
      wave: data.wave >= 25 && data.wave <= 500 ? Number(data.wave) : 100 };
  } catch {
    return { filmstrip: true, scissors: true, wave: 100 };
  }
}

export const display = signal(load());
export const curves = signal(false);
export function toggleCurves() {
  curves.value = !curves.peek();
  if (curves.peek() && !selectedVideo.peek()) progress.value = t("curveSelectionHint");
}

function change(patch: Partial<typeof display.value>) {
  display.value = { ...display.peek(), ...patch };
  try {
    localStorage.setItem(storage, JSON.stringify(display.peek()));
  } catch {
    // Retain the current display settings when browser storage is unavailable.
  }
}

export function TimelineDisplay() {
  const { filmstrip, scissors, wave } = display.value;
  return <Dropdown name="track-display" label={t("trackDisplay")} buttonClass="icon" trigger={<SlidersHorizontal />}>
    <label><input type="checkbox" name="filmstrip" checked={filmstrip}
      onChange={() => runCommand("timeline.filmstrip", () => change({ filmstrip: !filmstrip }))} />
      {t("showFilmstrip")}
    </label>
    <label><input type="checkbox" name="scissors" checked={scissors}
      onChange={() => runCommand("timeline.scissors", () => change({ scissors: !scissors }))} />
      {t("showPlayheadSplit")}
    </label>
    <label><input type="checkbox" name="curves" checked={curves.value}
      onChange={() => runCommand("curves", toggleCurves)} />
      {t("showCurves")}<kbd>{keyLabel("curves")}</kbd>
    </label>
    <hr />
    <label>{t("waveScale")}<output>{wave}%</output></label>
    <input type="range" name="wave" aria-label={t("waveScale")} min={25} max={500} step={25} value={wave}
      onInput={e => {
        const value = e.currentTarget.valueAsNumber;
        runCommand("timeline.waveScale", () => change({ wave: value }));
      }} />
    <small>{t("waveScaleHint")}</small>
    <button type="button" data-keep-open onClick={() => runCommand("timeline.waveScale", () => change({ wave: 100 }))}>
      {t("resetWaveScale")}
    </button>
  </Dropdown>;
}
