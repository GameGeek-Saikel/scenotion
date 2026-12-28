/** @jsxImportSource preact */
import { useMemo } from "preact/hooks";
import { chapterIntervals, chapterStarts, type ChapterSource } from "../../src/narration/chapters";
import type { Delivery } from "../../src/narration/delivery";
import { state } from "../narration/studio";
import { runtime } from "../plugins/state";
import { dl } from "./DeliveryEncoding";

export function DeliveryChapters({ options, seconds, change }: {
  options: Delivery;
  seconds: number;
  change: (source?: ChapterSource) => void;
}) {
  const script = state.value!.script;
  const source = options.chapters;
  const start = options.range?.start ?? 0;
  const board = !!runtime.storyboard;
  const { markers, shots, current } = useMemo(() => {
    const markers = chapterIntervals(chapterStarts(script, "markers"), start, seconds);
    const shots = board ? chapterIntervals(chapterStarts(script, "storyboard"), start, seconds) : [];
    const current = Array.isArray(source) ? chapterIntervals(chapterStarts(script, source), start, seconds)
      : source === "markers" ? markers : source === "storyboard" ? shots : [];
    return { markers, shots, current };
  }, [script, start, seconds, source, board]);

  if (!markers.length && !shots.length && !source) return null;
  return <>
    <label>{dl("chapters")}
      <select name="chapters" value={Array.isArray(source) ? "custom" : source ?? "off"}
        onChange={event => {
          const value = event.currentTarget.value;
          if (value !== "custom") change(value === "markers" || value === "storyboard" ? value : undefined);
        }}>
        <option value="off">{dl("off")}</option>
        {(markers.length || source === "markers") ? <option value="markers" disabled={!markers.length}>
          {dl("markerChapters")} ({markers.length})
        </option> : null}
        {(shots.length || source === "storyboard") ? <option value="storyboard" disabled={!shots.length}>
          {dl("boardChapters")} ({shots.length})
        </option> : null}
        {Array.isArray(source) && <option value="custom">{dl("customChapters")} ({current.length})</option>}
      </select>
    </label>
    {source && <details class="dl-chapters">
      <summary>{dl("reviewChapters")}</summary>
      {current.map(chapter => <div key={chapter.from}>
        <time>{(chapter.from / 1000).toFixed(3)} s</time><span>{chapter.title || "—"}</span>
      </div>)}
    </details>}
  </>;
}
