/** @jsxImportSource preact */
import { DockCard } from "../../../../editor/workspace/Dock";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { useApplication } from "@scenotion/ui";
import {
  ArrowDown, ArrowUp, Clapperboard, Clock3, Copy, Film, GripVertical, ListOrdered,
  MapPin, Pin, PinOff, Plus, Trash2, Video,
} from "lucide-preact";
import type { StoryShot, storySpans } from "../../../../src/narration/storyboard";
import { t } from "../../../../editor/i18n/messages";
import { thumbnail } from "../../../../editor/narration/sources";
import { time } from "../../../../editor/workspace/shared";
import { activeEditorPage } from "../../../../editor/plugins/extensions";
import { AssetPicker } from "./AssetPicker";
import { ShotImages } from "./Gallery";
import { imageUrl } from "./images";
import { board, change, newShotId } from "./draft";
import { numberOf, selectedShot } from "./navigation";
import { panels, StoryHeader } from "./Panels";
import { insertLongText } from "./Writing";

type Span = ReturnType<typeof storySpans>[number];

function move(id: string, to: number) {
  change(draft => {
    const from = draft.shots.findIndex(s => s.id === id);
    if (from < 0 || from === to) return;
    const [item] = draft.shots.splice(from, 1);
    draft.shots.splice(to, 0, item);
  });
  selectedShot.value = id;
}

export function ShotList({ spans, active, add }: {
  spans: Span[]; active?: Span; add(): void;
}) {
  const [drag, setDrag] = useState("");
  const [over, setOver] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const count = spans.length;
  const total = spans.at(-1)?.end ?? 0;
  const auto = !!count && spans.every(({ shot }) => shot.marker !== undefined);
  useLayoutEffect(() => {
    list.current?.querySelector(".sb-row[aria-current=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active?.shot.id, active?.index]);
  return <DockCard name="board" class="card sb-list">
    <StoryHeader name="board">
      <h2><ListOrdered />{t("sbBoard")}</h2>
      {count > 0 && <small>{count}</small>}
      <div class="grow" />
      {count > 0 && <time><Clock3 />{time(total, 1)}</time>}
      <button class="icon" title={t("sbAdd")} aria-label={t("sbAdd")} onClick={add}><Plus /></button>
    </StoryHeader>
    <div class="sb-rows" ref={list}>
      {spans.map(({ shot, index, start }) => {
        const cover = shot.images?.[0];
        const img = cover ? imageUrl(cover.file) : shot.picture && thumbnail(shot.picture, "");
        const scene = shot.scene?.trim();
        const summary = shot.visual?.trim() || shot.dialogue?.trim() || shot.sound?.trim();
        return <button key={shot.id} class="sb-row" data-shot-id={shot.id} aria-current={active?.shot.id === shot.id}
          data-drop={over === shot.id} draggable
          onClick={() => {
            selectedShot.value = shot.id;
            if (!panels.visible("shot")) panels.reveal("shot");
          }}
          onDragStart={e => {
            e.dataTransfer!.effectAllowed = "move";
            e.dataTransfer!.setData("application/x-scenotion-shot", shot.id);
            setDrag(shot.id);
          }}
          onDragOver={e => {
            if (!drag || drag === shot.id) return;
            e.preventDefault();
            setOver(shot.id);
          }}
          onDragEnd={() => { setDrag(""); setOver(""); }}
          onDrop={e => {
            e.preventDefault();
            if (drag) move(drag, index);
            setDrag(""); setOver("");
          }}>
          <GripVertical class="sb-grip" />
          <span class="sb-num">{numberOf(index)}</span>
          {img && <img src={img} alt={cover?.name ?? ""} class={cover ? "sb-row-cover" : ""} loading="lazy" draggable={false} />}
          <span class="sb-row-copy">
            <strong dir="auto">{scene || summary || t("sbBlank")}</strong>
            {scene && summary && <span dir="auto">{summary}</span>}
            <small>{time(start, 1)} <span>·</span> {shot.duration} s</small>
          </span>
          {shot.marker !== undefined ? <Pin class="sb-marked" /> : shot.picture && !img && <Film />}
        </button>;
      })}
      {!count && <small class="sb-list-empty">{t("sbBoardEmpty")}</small>}
    </div>
    {count > 0 && <footer>
      <button data-tip={t(auto ? "sbClearHint" : "sbMarkAllHint")}
        onClick={() => change(draft => {
          for (const shot of draft.shots) {
            if (auto) delete shot.marker;
            else shot.marker ??= "auto";
          }
        })}>
        {auto ? <PinOff /> : <MapPin />}{t(auto ? "sbClearMarks" : "sbMarkAll")}
      </button>
    </footer>}
  </DockCard>;
}

export function ShotEditor({ span, spans }: { span: Span; spans: Span[] }) {
  const { player } = useApplication();
  const { shot, index, start, end } = span;
  const pinned = shot.marker;
  const fixed = typeof pinned === "number";
  const at = fixed ? pinned : start;
  const count = spans.length;
  const remaining = 86400 - spans[count - 1].end;
  const [confirm, ask] = useState(false);
  const update = (fn: (item: StoryShot) => void) => change(draft => {
    const item = draft.shots.find(s => s.id === shot.id);
    if (item) fn(item);
  });
  const setDuration = (input: HTMLInputElement) => {
    if (input.validity.valid) update(s => { s.duration = input.valueAsNumber; });
  };
  function duplicate() {
    const id = newShotId();
    change(draft => {
      const copy = structuredClone(shot);
      delete copy.marker;
      draft.shots.splice(index + 1, 0, { ...copy, id });
    });
    selectedShot.value = id;
  }
  function remove() {
    change(draft => {
      draft.shots.splice(index, 1);
      selectedShot.value = (draft.shots[index] ?? draft.shots[index - 1])?.id ?? "";
    });
  }
  return <DockCard name="shot" class="card sb-editor">
    <StoryHeader name="shot">
      <h2><Clapperboard />{t("sbShot")} {numberOf(index)}</h2>
      <time>{time(start, 1)} – {time(end, 1)}</time>
      <div class="grow" />
      <button class="icon" title={t("sbUp")} disabled={index === 0} onClick={() => move(shot.id, index - 1)}><ArrowUp /></button>
      <button class="icon" title={t("sbDown")} disabled={index + 1 === count} onClick={() => move(shot.id, index + 1)}><ArrowDown /></button>
      <button class="icon" title={t("sbDuplicate")} disabled={count >= 2000 || shot.duration > remaining} onClick={duplicate}><Copy /></button>
      <button class="icon" title={t("sbRemove")} onClick={() => ask(!confirm)}><Trash2 /></button>
    </StoryHeader>
    {confirm && <div class="sb-confirm">
      <span>{t("sbRemoveHint")}</span>
      <button onClick={() => ask(false)}>{t("cancel")}</button>
      <button class="danger" onClick={remove}>{t("remove")}</button>
    </div>}
    <div class="sb-fields">
      <div class="sb-scene">
        <label>{t("scene")}
          <input name="scene" dir="auto" value={shot.scene ?? ""} maxLength={120}
            list="sb-scenes" placeholder={t("sb_hint_scene")}
            onInput={e => update(s => { s.scene = e.currentTarget.value; })} />
        </label>
        <datalist id="sb-scenes">
          {[...new Set(board.value.shots.map(s => s.scene))]
            .map(name => name && <option value={name} key={name} />)}
        </datalist>
        <label>{t("sbDuration")} (s)
          <input name="duration" type="number" min={0.04} max={shot.duration + remaining} step="any" required value={shot.duration}
            onInput={e => setDuration(e.currentTarget)} onBlur={e => {
              if (!e.currentTarget.validity.valid) e.currentTarget.value = String(shot.duration);
            }} />
        </label>
      </div>
      <ShotImages shot={shot} />
      {(["visual", "dialogue", "sound"] as const).map(key =>
        <div class="sb-field" key={key}>
          <label>{t("sb_" + key)}
            <textarea name={key} rows={key === "visual" ? 3 : 2} maxLength={50000} dir="auto"
              placeholder={t("sb_hint_" + key)} value={shot[key] ?? ""}
              onBeforeInput={insertLongText}
              onInput={e => update(s => { s[key] = e.currentTarget.value; })} />
          </label>
          {key === "visual" && <AssetPicker kind="picture" file={shot.picture} select={file => update(s => { s.picture = file; })} />}
          {key === "sound" && <AssetPicker kind="audio" file={shot.audio} select={file => update(s => { s.audio = file; })} />}
        </div>)}
    </div>
    <footer>
      <button aria-pressed={pinned === "auto"} data-tip={t("sbAutoHint")} onClick={() => update(s => {
        if (pinned === "auto") delete s.marker;
        else s.marker = "auto";
      })}><Pin />{t("sbAuto")}</button>
      <button aria-pressed={fixed} data-tip={t("sbPinHint")} onClick={() => update(s => {
        if (fixed) delete s.marker;
        else s.marker = player.status.time;
      })}><MapPin />{t("sbAtPlayhead")}</button>
      <div class="grow" />
      {pinned !== undefined && <button class="sb-locate" title={t("sbLocate")} onClick={() => {
        player.requestSeek(Math.round(at * player.status.fps));
        activeEditorPage.value = "video";
      }}><Video />{time(at, 1)}</button>}
    </footer>
  </DockCard>;
}
