/** @jsxImportSource preact */
import { DockCard } from "../../../../editor/workspace/Dock";
import { useApplication } from "@scenotion/ui";
import { useEffect, useState } from "preact/hooks";
import { AudioLines, Film, Globe2, GripVertical, Languages, Search, Sparkles, X } from "lucide-preact";
import { languageName } from "../../../../src/narration/model";
import { mediaKind, type TransitionPreset } from "../../../../src/narration/transitions";
import { t } from "../../../../editor/i18n/messages";
import { error, locale, selected } from "../../../../editor/narration/studio";
import { PaneHeader } from "../../../../editor/workspace/Layout";
import { locked, panel, selectedAudio, selectedVideo } from "../../../../editor/workspace/shared";
import { runtime } from "../../../../editor/plugins/state";
import { applyPreset, blocked, canLocalize, cuts, dragging, focused, localOnly } from "./actions";
import { dragType } from "./Lane";
import { Thumbnail } from "./Thumbnail";

export default function Library() {
  const { player } = useApplication();
  const [kind, setKind] = useState<TransitionPreset["kind"]>("video");
  const [query, setQuery] = useState<string>();
  const presets = [...runtime.transitions.values()].filter(p => p.kind === kind &&
    (!query || t(p.title).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
  useEffect(() => {
    const stop = () => { dragging.value = null; };
    window.addEventListener("dragend", stop);
    window.addEventListener("blur", stop);
    return () => {
      stop();
      window.removeEventListener("dragend", stop);
      window.removeEventListener("blur", stop);
    };
  }, []);
  function apply(preset: TransitionPreset) {
    const target = panel.value === "original" ? "audio" : panel.value === "voice" ? "voice" : "video";
    const id = target === "audio" ? selectedAudio.value : target === "voice" ? selected.value : selectedVideo.value;
    const candidates = cuts.value.filter(c => !blocked(c) && mediaKind(c) === preset.kind);
    const point = candidates.find(c => c === focused.value)
      ?? candidates.find(c => c.kind === target && c.left === id)
      ?? candidates.find(c => c.kind === target && c.right === id)
      ?? candidates.find(c => Math.abs(c.cut - player.status.time) <= 1 / player.status.fps);
    if (!point) { error.value = t("fxHint"); return; }
    player.togglePlayback(false);
    applyPreset(point, preset);
    player.requestSeek(Math.round(point.cut * player.status.fps));
  }
  const scope = localOnly.value ? t("fxOverride") + " · " + languageName(locale.value) : t("fxShared");
  return <DockCard name="fxLibrary" class="card fx-library">
    <PaneHeader name="fxLibrary">
      {query === undefined ? <>
        <h2><Sparkles />{t("fxLibrary")}</h2>
        <span class="grow" />
        {canLocalize() && <button class="icon" aria-pressed={localOnly.value}
          aria-label={scope} title={scope + " · " + t("fxScope")} onClick={() => { localOnly.value = !localOnly.value; }}>
          {localOnly.value ? <Languages /> : <Globe2 />}
        </button>}
        <button class="icon" title={t("fxSearch")} aria-label={t("fxSearch")} onClick={() => setQuery("")}><Search /></button>
      </> : <>
        <input autoFocus type="search" placeholder={t("fxSearch")} aria-label={t("fxSearch")} value={query}
          onInput={e => setQuery(e.currentTarget.value)} onKeyDown={e => { if (e.key === "Escape") setQuery(undefined); }} />
        <button class="icon" title={t("close")} onClick={() => setQuery(undefined)}><X /></button>
      </>}
    </PaneHeader>
    <div class="fx-tabs" role="group" aria-label={t("fxLibrary")}>
      <button aria-pressed={kind === "video"} onClick={() => setKind("video")}><Film />{t("fxVideo")}</button>
      <button aria-pressed={kind === "audio"} onClick={() => setKind("audio")}><AudioLines />{t("fxAudio")}</button>
    </div>
    <div class="fx-list" key={kind}>
      {!presets.length && <small>{t("fxEmpty")}</small>}
      {presets.map(preset => <button key={preset.id} class="fx-preset" data-preset={preset.id}
        draggable={!locked()} disabled={locked()} data-tip={t(preset.title) + "\n" + t("fxHint")}
        onDragStart={e => {
          if (!e.dataTransfer) return;
          e.dataTransfer.setData(dragType, preset.id);
          e.dataTransfer.effectAllowed = "copy";
          dragging.value = preset;
        }}
        onClick={() => apply(preset)}>
        <Thumbnail preset={preset} />
        <span>{t(preset.title)}</span>
        <small>{preset.duration} s</small>
        <GripVertical />
      </button>)}
    </div>
  </DockCard>;
}
