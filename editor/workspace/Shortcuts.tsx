/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { useApplication } from "@scenotion/ui";
import { Keyboard, Plus, RotateCcw, Search, X } from "lucide-preact";
import { t } from "../i18n/messages";
import { extensions, runCommand } from "../plugins/extensions";
import { PasteDialog } from "./ClipboardTools";
import { dismissBackdrop } from "./Controls";
import { editHistory, saveCurrent, toggleSnapping, useEditing } from "./editCommands";
import { chord, shortcutPattern } from "../../src/plugins/extensions";
import { actionFor, conflictFor, coverKeys, defaultBindings, gradeKeys, currentBindings, isClassic, pluginBinding, saveBindings, shortcutText, type Action, type Bindings } from "./keymap";
import { restorePane } from "./Layout";
import { boxSelection, editTool, locked } from "./shared";
import { toggleCurves } from "./TimelineDisplay";
import { useMarkerCommand } from "./TimelineTools";

export function Shortcuts() {
  const marker = useMarkerCommand();
  const { player } = useApplication();
  const { cut, discard, clipboard } = useEditing();
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        ((e.target as HTMLElement).closest?.(".editor-tabs") &&
          ["ArrowLeft", "ArrowRight", "Home", "End", "Enter", "Space"].includes(e.code)) ||
        document.querySelector(".tracks[data-dragging-track]") ||
        document.querySelector(".strip[data-selecting]") ||
        (e.code === "Escape" && (e.target as HTMLElement).matches?.(".track-rename")) ||
        e.isComposing ||
        document.querySelector("dialog[open], .dropdown:popover-open, .marker-editor:popover-open") ||
        (e.target as HTMLElement).closest?.("dialog") ||
        (e.code === "Escape" && document.querySelector(".mx-module:popover-open"))
      )
        return;
      if (e.code === "Escape" && !document.fullscreenElement && restorePane()) {
        e.preventDefault();
        return;
      }
      const command = actionFor(e);
      if ((command === "remove" || command === "ripple") && (e.target as HTMLElement).closest?.(".curve-point")) return;
      if (command === "save") {
        e.preventDefault();
        if (!e.repeat && !locked()) runCommand(command, saveCurrent);
        return;
      }
      if (
        (e.target as HTMLElement).closest?.(
          "input:not([type=range]),textarea,select,[contenteditable]",
        )
      )
        return;
      if (!command) return;
      const actions: Partial<Record<Action, () => void>> = {
        curves: toggleCurves,
        trim: () => { player.togglePlayback(false); editTool.value = "trim"; },
        blade: () => { player.togglePlayback(false); editTool.value = "blade"; },
        undo: () => editHistory(), redo: () => editHistory(true), split: cut,
        ...clipboard,
        snap: toggleSnapping,
        marker: () => marker(undefined, "add"), editMarker: () => marker(undefined, "edit"),
        addEditMarker: () => marker(undefined, "addEdit"), removeMarker: () => marker(undefined, "remove"),
        select: () => {
          editTool.value = "select";
          if (e.code === "Escape") boxSelection.value = new Set();
        },
        remove: () => discard(false), ripple: () => discard(true),
      };
      const fn = actions[command];
      if (!fn) return;
      e.preventDefault();
      e.stopPropagation();
      if (!locked() && !e.repeat) runCommand(command, fn);
    }
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  return <PasteDialog />;
}

const groups = {
  shortcutProject: ["undo", "redo", "save"],
  shortcutEdit: ["select", "trim", "blade", "snap", "split", "remove", "ripple", "copyClips", "cutClips",
    "pasteClips", "insertClips", "pasteAttributes", "pasteTo", "selectAll", "deselect"],
  shortcutPlayback: ["play", "stop", "loop", "reverse", "forward", "mute", "record"],
  shortcutNavigation: ["gotoTimecode", "previous", "next", "previousEdit", "nextEdit", "first", "last"],
  editRange: ["markIn", "markOut", "markClip", "markSelection", "gotoIn", "gotoOut", "clearIn", "clearOut", "clearRange"],
  shortcutMarkers: ["marker", "editMarker", "addEditMarker", "removeMarker", "previousMarker", "nextMarker"],
  cvCover: Object.keys(coverKeys) as Action[],
  cgPage: Object.keys(gradeKeys) as Action[],
  shortcutZoom: ["curves", "fitTimeline", "zoomIn", "zoomOut", "fitView", "actualViewSize"],
} satisfies Record<string, Action[]>;
const labels: Partial<Record<Action, string>> = {
  select: "pointerTool", trim: "trimTool", snap: "snapping", save: "saveProject",
  remove: "removeSelected", ripple: "rippleDelete", selectAll: "selectAllClips", deselect: "deselectClips",
  play: "playPause", stop: "stopPlayback", reverse: "previewPlayReverse", forward: "play", mute: "audioOff",
  first: "firstFrame", last: "lastFrame", markIn: "dl_in", markOut: "dl_out", marker: "addMarker",
  curves: "showCurves", fitTimeline: "toggleTimelineFit",
};
const actionLabel = (action: Action) => t(labels[action] ?? action);

export function ShortcutDialog({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [draft, change] = useState<Bindings>(currentBindings);
  const [query, filter] = useState("");
  const [editing, record] = useState<{ action: Action; index: number }>();
  const [error, warn] = useState("");
  const defaults: Bindings = defaultBindings(isClassic());
  useLayoutEffect(() => { ref.current?.showModal(); }, []);
  function end() { record(undefined); warn(""); }
  function update(action: Action, keys: string[]) {
    const conflict = conflictFor(draft, action, keys);
    if (conflict) return warn(t("keyConflict") + " · " + actionLabel(conflict));
    change({ ...draft, [action]: keys });
    end();
  }
  function capture(event: KeyboardEvent) {
    if (!editing || event.isComposing) return;
    if (event.key === "Tab") { end(); return; }
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") return end();
    if (event.repeat || ["Shift", "Control", "Meta", "Alt"].includes(event.key)) return;
    const key = chord(event);
    if (!shortcutPattern.test(key)) return warn(t("keyUnsupported"));
    const plugin = pluginBinding(key);
    if (plugin) return warn(t("keyConflict") + " · " + plugin.title);
    const { action, index } = editing;
    const keys = draft[action].slice();
    keys[index] = key;
    update(action, [...new Set(keys)]);
  }
  const search = query.trim().toLowerCase();
  const match = (...parts: string[]) => parts.join(" ").toLowerCase().includes(search);
  const mouse = [
    [t("toggleClipPick"), "Ctrl+" + t("clipClick")], [t("addClipPick"), "Shift+" + t("clipClick")],
    [t("addMarquee"), "Ctrl+" + t("marqueeDrag")], [t("insertDrag"), "Shift+" + t("dragClip")],
    [t("skipSnap"), "Alt"], [t("scrollTracks"), t("wheel")], [t("panTimeline"), "Ctrl+" + t("wheel")],
    [t("trackHeight"), "Shift+" + t("wheel")], [t("zoom"), "Alt+" + t("wheel")],
  ];
  const local = extensions.flatMap(h => h.failed ? [] : [...h.shortcuts].map(([key, s]) => [s.title, shortcutText(key)]));
  function row(action: Action) {
    const keys = draft[action];
    const name = actionLabel(action);
    function button(index: number, key?: string) {
      const active = editing?.action === action && editing.index === index;
      const owner = key && pluginBinding(key);
      const title = owner ? t("keyConflict") + " · " + owner.title : t(key ? "keyChange" : "keyAdd");
      return <span key={index}>
        <button type="button" aria-label={name + " · " + title} title={title} data-key={key ?? ""}
          aria-pressed={active} class={owner ? "occupied" : ""}
          onClick={() => { warn(""); record(active ? undefined : { action, index }); }}>
          {active ? t("keyListening") : key ? shortcutText(key) : <Plus />}
        </button>
        {key && <button class="icon key-remove" aria-label={name + " · " + t("keyRemove")} title={t("keyRemove")}
          onClick={() => update(action, keys.filter(k => k !== key))}><X /></button>}
      </span>;
    }
    return <div class="row" key={action} data-action={action}>
      <span>{name}</span>
      <div class="key-options">
        {keys.map((key, i) => button(i, key))}
        {button(keys.length)}
        {keys.join() !== defaults[action].join() &&
          <button class="icon key-reset" aria-label={name + " · " + t("keyReset")} title={t("keyReset")}
            onClick={() => update(action, defaults[action])}><RotateCcw /></button>}
      </div>
    </div>;
  }
  const sections = Object.entries(groups).map(([group, entries]) => {
    const actions = entries.filter(id => match(t(group), actionLabel(id), ...draft[id].map(shortcutText)));
    return actions.length ? <section key={group}><h3>{t(group)}</h3>{actions.map(row)}</section> : null;
  });
  for (const [group, items] of [["keyMouse", mouse], ["pluginManager", local]] as const) {
    const matches = items.filter(([label, key]) => match(t(group), label, key));
    if (matches.length) sections.push(<section key={group}>
      <h3>{t(group)}</h3>
      {matches.map(([label, key]) => <div class="row" key={key}><span>{label}</span><kbd>{key}</kbd></div>)}
    </section>);
  }
  return (
    <dialog ref={ref} onClose={close} class="hotkeys" aria-label={t("shortcuts")} onClick={dismissBackdrop}
      onKeyDownCapture={capture} onPointerDown={e => { if (!(e.target as Element).closest("[data-key]")) end(); }}>
      <header>
        <h2><Keyboard />{t("shortcuts")}</h2>
        <small>{t(isClassic() ? "style_classic" : "style_resolve")}</small>
        <span class="grow" />
        <label class="key-search"><Search /><input type="search" value={query}
          placeholder={t("keySearch")} aria-label={t("keySearch")} onInput={e => filter(e.currentTarget.value)} /></label>
        <button class="icon" title={t("close")} onClick={() => ref.current?.close()}><X /></button>
      </header>
      <div class="shortcut-groups">
        {sections.some(Boolean) ? sections : <div class="empty">{t("keyNoMatch")}</div>}
      </div>
      <footer>
        <button class="key-defaults" onClick={() => { change(defaults); end(); }}><RotateCcw />{t("keyResetAll")}</button>
        <small role="status" class={error ? "danger" : ""}>
          {error || t(editing ? "keyCancel" : "keyEditHint")}
        </small>
        <button class="primary" disabled={!!editing} onClick={() => {
          saveBindings(draft);
          ref.current?.close();
        }}>{t("save")}</button>
      </footer>
    </dialog>
  );
}
