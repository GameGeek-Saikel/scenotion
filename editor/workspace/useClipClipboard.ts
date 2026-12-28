import { availableLanguages } from "../plugins/state";
import { signal } from "@preact/signals";
import { cutFor } from "../../src/narration/languageCuts";
import { useApplication } from "@scenotion/ui";
import { pasteAttributes, type Attribute } from "../../src/narration/clipAttributes";
import { copyMedia, pasteMedia, type ClipClipboard, type PasteOptions } from "../../src/narration/clipClipboard";
import { clipsLocked, deleteClips } from "../../src/narration/clipSelection";
import type { VideoClip } from "../../src/narration/video";
import { t } from "../i18n/messages";
import { action, current, edit, error, progress, state } from "../narration/studio";
import { selectClips, selectedKeys } from "./BoxEdit";

// Keep media separate from the system clipboard and accessible across workspace tabs.
export const clipboard = signal<ClipClipboard | undefined>(undefined);
export const pasteRequest = signal<{
  kind: "tracks" | "attributes";
  source: ClipClipboard;
  targets: Set<string>;
  apply: (options: PasteOptions, fields: Set<Attribute>, sound: number) => void;
} | null>(null);

export function useClipClipboard(implicit: VideoClip[]) {
  const { player } = useApplication();
  function copy(cut: boolean) {
    const picked = selectedKeys();
    if (!picked.size) return;
    if (cut) player.togglePlayback(false);
    void action(async () => {
      const data = state.peek()!;
      const track = current()!;
      const source = cutFor(data.script, track.locale);
      const video = source.video ?? implicit;
      const snapshot = copyMedia(source, track, video, picked, data.tracks, availableLanguages(data.script.settings));
      if (!snapshot) throw Error(t("clipboardMediaOnly"));
      if (cut) {
        if (snapshot.captions?.length) throw Error(t("copyCaptionOnly"));
        const keys = new Set(snapshot.items.map(item => item.key));
        if (clipsLocked(data.script, snapshot.items, keys)) throw Error(t("trackMoveLocked"));
        if (data.script.lines.some(line => Object.values(line.binding ?? {}).some(link =>
          link?.kind === "original" && keys.has("original:" + link.id))))
          throw Error(t("clipboardBoundCaption"));
        await edit(script => {
          const reason = deleteClips(script, data.tracks, track, video, keys, false);
          if (reason) throw Error(t(reason));
        }, data);
        selectClips(new Set());
      }
      clipboard.value = snapshot;
      progress.value = t(cut ? "clipsCut" : "clipsCopied").replace("%count%", String(snapshot.items.length));
    });
  }
  function paste(options: PasteOptions, prompt?: "tracks" | "attributes") {
    const snapshot = clipboard.peek();
    if (!snapshot || snapshot.project !== state.peek()?.script.project) {
      error.value = t("clipboardEmpty");
      return;
    }
    player.togglePlayback(false);
    const at = player.onFrameChanged.current / player.status.fps;
    const revision = state.peek()!.revision;
    const targets = selectedKeys();
    const apply = (placement: PasteOptions, fields: Set<Attribute>, sound: number) => {
      void action(async () => {
        const data = state.peek()!;
        if (prompt && revision !== data.revision) throw Error(t("pasteStale"));
        const track = current()!;
        let keys: Set<string> | undefined;
        await edit(script => {
          const video = script.video ?? implicit;
          if (prompt === "attributes") {
            const reason = pasteAttributes(script, track, video, snapshot, targets, fields, sound);
            if (reason) throw Error(t(reason));
            return;
          }
          const result = pasteMedia(script, data.tracks, track, video, snapshot, at, placement);
          if (typeof result === "string") throw Error(t(result));
          keys = result;
        }, data);
        if (keys) selectClips(keys);
      });
    };
    if (prompt) pasteRequest.value = { kind: prompt, source: snapshot, targets, apply };
    else apply(options, new Set(), 0);
  }
  return {
    copyClips: () => copy(false), cutClips: () => copy(true),
    pasteClips: () => paste({}), insertClips: () => paste({ insert: true }),
    pasteTo: () => paste({}, "tracks"), pasteAttributes: () => paste({}, "attributes"),
  };
}
