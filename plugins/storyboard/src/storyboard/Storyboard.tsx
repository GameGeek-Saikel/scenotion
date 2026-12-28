/** @jsxImportSource preact */
import { DockCard } from "../../../../editor/workspace/Dock";
import { useEffect } from "preact/hooks";
import { Clapperboard, Plus } from "lucide-preact";
import { storySpans, type StoryShot } from "../../../../src/narration/storyboard";
import { t } from "../../../../editor/i18n/messages";
import { error } from "../../../../editor/narration/studio";
import { editHistory, saveCurrent } from "../../../../editor/workspace/editCommands";
import { actionFor } from "../../../../editor/workspace/keymap";
import { panels, StoryGrid, StoryHeader } from "./Panels";
import { locked } from "../../../../editor/workspace/shared";
import { runCommand } from "../../../../editor/plugins/extensions";
import { board, change, dirty, discard, newShotId, retry, saveFailed } from "./draft";
import { scriptTab, selectedShot } from "./navigation";
import { ShotEditor, ShotList } from "./Shots";
import { ImageImport } from "./Gallery";
import { importImages } from "./images";
import { Writing } from "./Writing";
import "./storyboard.css";

function Empty({ add }: { add(): void }) {
  return <DockCard name="shot" class="card sb-empty">
    <StoryHeader name="shot"><h2><Clapperboard />{t("sbShot")}</h2></StoryHeader>
    <div class="sb-intro">
      <svg class="sb-frames" viewBox="0 0 224 142" fill="none" aria-hidden="true">
        <g stroke="var(--outline)" fill="var(--surface)">
          <rect x="17" y="38" width="122" height="82" rx="7" transform="rotate(-12 78 79)" />
          <rect x="85" y="38" width="122" height="82" rx="7" transform="rotate(12 146 79)" />
        </g>
        <rect x="45" y="19" width="134" height="96" rx="7" fill="var(--panel)" stroke="var(--accent)" />
        <path d="M56 30h112v56H56z" fill="var(--surface)" />
        <circle cx="141" cy="46" r="8" fill="var(--gold)" />
        <path d="M76 86l41-30 22 15 13-7 16 12v10z" fill="var(--violet)" opacity=".56" />
        <path d="M56 80l32-32 42 38H56z" fill="var(--accent)" opacity=".7" />
        <path d="M57 97h70m-70 8h42" stroke="var(--muted)" stroke-linecap="round" />
        <path d="M196 12v18m-9-9h18M26 23v10m-5-5h10" stroke="var(--accent)" stroke-linecap="round" />
      </svg>
      <h2>{t("sbFirst")}</h2>
      <p>{t("sbIntro")}</p>
      <button class="primary" onClick={add}><Plus />{t("sbAdd")}</button>
      <ImageImport />
    </div>
  </DockCard>;
}

function save() {
  retry();
  runCommand("save", saveCurrent);
}

export default function Storyboard() {
  const spans = storySpans(board.value);
  const active = spans.find(s => s.shot.id === selectedShot.value) ?? spans[0];

  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const files = event.clipboardData?.files;
      if (!files?.length || event.defaultPrevented || document.querySelector("dialog[open]") ||
          !Array.from(files).some(file => file.type.startsWith("image/"))) return;
      event.preventDefault();
      importImages(files, active?.shot.id);
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [active?.shot.id]);

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector("dialog[open], .dropdown:popover-open")) return;
      if (e.code === "Escape" && !document.fullscreenElement && panels.restorePane()) {
        e.preventDefault();
        return;
      }
      const cmd = actionFor(e);
      const text = (e.target as Element)?.closest?.("input,textarea,select,[contenteditable]");
      if (cmd === "save") {
        e.preventDefault();
        if (!e.repeat && !locked()) save();
      } else if (!text && (cmd === "undo" || cmd === "redo")) {
        e.preventDefault();
        if (!e.repeat && !locked()) runCommand(cmd, () => editHistory(cmd === "redo"));
      }
    };
    window.addEventListener("keydown", keys, true);
    return () => window.removeEventListener("keydown", keys, true);
  }, []);

  function add(paragraphs?: string[]) {
    const lines = paragraphs ?? [""];
    if (lines.length + spans.length > 2000 || lines.some(line => line.length > 50000) ||
      (spans.at(-1)?.end ?? 0) + lines.length * 3 > 86400) {
      error.value = t("sbLimit");
      return;
    }
    const field = scriptTab.value === "draft" ? "dialogue" : scriptTab.value === "music" ? "sound" : "visual";
    const shots = lines.map((line): StoryShot => ({
      id: newShotId(), duration: 3, ...(line && { [field]: line }),
    }));
    change(draft => { draft.shots.push(...shots); });
    selectedShot.value = shots[0].id;
    panels.reveal("shot");
  }

  return <div class="sb-page" aria-busy={dirty.value}
    onDragOverCapture={e => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      e.currentTarget.dataset.importing = "true";
    }}
    onDragLeave={e => {
      if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))
        delete e.currentTarget.dataset.importing;
    }}
    onDropCapture={e => {
      delete e.currentTarget.dataset.importing;
      if (!e.dataTransfer?.files.length) return;
      e.preventDefault();
      e.stopPropagation();
      const row = (e.target as Element).closest<HTMLElement>("[data-shot-id]");
      importImages(e.dataTransfer.files, row?.dataset.shotId ?? active?.shot.id);
    }}>
    {saveFailed.value && <div class="sb-failed" role="alert">
      <span>{t("sbUnsaved")}</span>
      <button disabled={locked()} onClick={save}>{t("sbRetry")}</button>
      <button disabled={locked()} onClick={() => {
        if (window.confirm(t("sbDiscardHint"))) { discard(); error.value = ""; }
      }}>{t("sbDiscard")}</button>
    </div>}
    <small class="sb-saved" role="status">
      {t(saveFailed.value ? "sbUnsaved" : dirty.value ? "sbSaving" : "sbSaved")}
    </small>
    <StoryGrid
      writing={<Writing add={add} />}
      shot={active ? <ShotEditor key={active.shot.id} span={active} spans={spans} />
        : <Empty add={() => add()} />}
      board={<ShotList spans={spans} active={active} add={() => add()} />} />
  </div>;
}
