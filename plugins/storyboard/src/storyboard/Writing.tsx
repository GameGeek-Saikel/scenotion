/** @jsxImportSource preact */
import { DockCard } from "../../../../editor/workspace/Dock";
import { useRef } from "preact/hooks";
import { useApplication } from "@scenotion/ui";
import { BookOpenText, Clapperboard, ListTree, Maximize2, Minimize2, Music2, Pin, PinOff } from "lucide-preact";
import { scriptFields } from "../../../../src/narration/storyboard";
import { t } from "../../../../editor/i18n/messages";
import { error } from "../../../../editor/narration/studio";
import { time } from "../../../../editor/workspace/shared";
import { AssetPicker } from "./AssetPicker";
import { board, change } from "./draft";
import { scriptTab } from "./navigation";
import { panels, StoryHeader } from "./Panels";

const icons = { outline: ListTree, draft: BookOpenText, music: Music2 };

// Chromium inserts thousands of short lines one at a time. Replace the
// selection once for bulk input and keep ordinary typing and IME edits native.
export function insertLongText(event: InputEvent) {
  if (!event.cancelable || event.isComposing || !event.data ||
      (event.inputType !== "insertText" && event.inputType !== "insertFromPaste")) return;
  const input = event.currentTarget as HTMLTextAreaElement;
  const text = event.data.replace(/\r\n?/g, "\n");
  if (input.value.length - (input.selectionEnd - input.selectionStart) + text.length > input.maxLength) {
    event.preventDefault();
    error.value = t("sbTooLong") + " · " + input.maxLength;
    return;
  }
  if (text.length < 500 || text.split("\n", 501).length <= 500) return;
  event.preventDefault();
  input.setRangeText(text, input.selectionStart, input.selectionEnd, "end");
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

export function Writing({ add }: { add(paragraphs: string[]): void }) {
  const { player } = useApplication();
  const input = useRef<HTMLTextAreaElement>(null);
  const tab = scriptTab.value;
  const value = board.value[tab] ?? "";
  const pinned = board.value.markers?.[tab];
  const title = t(pinned === undefined ? "sbPinText" : "sbUnpin");
  const chars = value.replace(/\s/g, "").length;
  const wide = panels.visible("writing") && !panels.visible("shot") && !panels.visible("board");
  return <DockCard name="writing" class="card sb-writing">
    <StoryHeader name="writing">
      {scriptFields.map(field => {
        const Icon = icons[field];
        return <button class="sb-mode" key={field} aria-pressed={tab === field}
          onClick={() => { scriptTab.value = field; }}>
          <Icon />{t("sb_" + field)}
        </button>;
      })}
      <div class="grow" />
      <button class="icon" title={t(wide ? "sbCollapse" : "sbExpand")} onClick={() => panels.maximize("writing")}>
        {wide ? <Minimize2 /> : <Maximize2 />}
      </button>
    </StoryHeader>
    <div class="sb-paper">
      {tab === "music" && <AssetPicker kind="soundtrack" file={board.value.soundtrack}
        select={file => change(draft => { draft.soundtrack = file; })} />}
      <textarea ref={input} name={tab} key={tab} aria-label={t("sb_" + tab)}
        maxLength={tab === "draft" ? 200000 : 50000} dir="auto"
        value={value} placeholder={t("sb_hint_" + tab)}
        onBeforeInput={insertLongText}
        onInput={e => change(draft => { draft[tab] = e.currentTarget.value; })} />
    </div>
    <footer>
      <small>{chars} {t("sbChars")}</small>
      <button class="sb-text-pin" aria-label={title} title={title} aria-pressed={pinned !== undefined}
        disabled={pinned === undefined && !chars && !(tab === "music" && board.value.soundtrack)}
        onClick={() => change(draft => {
          if (pinned === undefined) (draft.markers ??= {})[tab] = player.status.time;
          else delete draft.markers?.[tab];
        })}>{pinned !== undefined ? <><PinOff />{time(pinned, 1)}</> : <Pin />}</button>
      <div class="grow" />
      <button class="sb-split" data-tip={t("sbSplitHint")} disabled={!chars} onClick={() => {
        const el = input.current!;
        const part = value.slice(el.selectionStart, el.selectionEnd).trim() || value;
        add(part.split(/\n\s*\n/u).map(p => p.trim()).filter(Boolean));
      }}><Clapperboard />{t("sbSplit")}</button>
    </footer>
  </DockCard>;
}
