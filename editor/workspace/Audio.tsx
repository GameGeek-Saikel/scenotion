/** @jsxImportSource preact */
import { lib } from "./libraryApi";
import { linkSource } from "./LibraryTools";
import { Music, AudioLines, FileAudio, Plus, Headphones } from "lucide-preact";
import { basicFormats } from "../../src/plugins/media";
import { runtime } from "../plugins/state";
import { useApplication } from "@scenotion/ui";
import type { VideoAsset } from "../../src/narration/timeline";
import type { Original } from "../../src/narration/video";
import { t } from "../i18n/messages";
import { BASE, readJson } from "../narration/api";
import { languageAssets, mediaLabel, mediaLanguage } from "../narration/mediaLanguages";
import {
  action,
  current,
  edit,
  progress,
  query,
  refresh,
  state,
  trackLocked,
} from "../narration/studio";
import { activeAudioLane, locked, openPanel, selectedAudio, time } from "./shared";
import { audioPlacement, uid } from "./sequence";
import { dropMedia } from "../../src/narration/clipSelection";
import type { VideoClip } from "../../src/narration/video";


export function streamName(clip: Original) {
  const asset = state.value?.videos.find((v) => v.file === clip.source);
  const index = clip.stream ?? 0;
  const stream = asset?.streams?.[index];
  return [
    asset?.name,
    !asset?.audioOnly && "A" + (index + 1),
    stream?.title,
    stream?.language !== "und" && stream?.language,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function addSound(
  asset: VideoAsset,
  start: number,
  stream = 0,
  lane = activeAudioLane.value,
  drop?: { video: VideoClip[]; insert: boolean },
  role?: Original["role"],
) {
  if (trackLocked("audio", lane)) return Promise.resolve();
  const id = uid();
  const duration = asset.streams?.[stream]?.duration ?? asset.audioDuration ?? asset.duration;
  const place = audioPlacement();
  return edit((script) => {
    script.originals?.forEach((c, i) => (c.lane = current()?.originals[i].lane ?? c.lane));
    if (script.project === "footage" && !state.value?.footage) script.video ??= [];
    const sound: Original = {
      id,
      source: asset.file,
      ...(role && { role }),
      stream,
      lane: drop ? lane : place(start, duration, lane),
      start,
      speed: 1,
      in: 0,
      out: duration,
    };
    if (drop) {
      const reason = dropMedia(script, current()!, drop.video, sound, start,
        { insert: drop.insert, tracks: state.peek()!.tracks });
      if (reason) throw Error(t(reason));
    } else (script.originals ??= []).push(sound);
  }).then(() => {
    activeAudioLane.value = current()?.originals.find((c) => c.id === id)?.lane ?? lane;
    selectedAudio.value = id;
    openPanel("original");
  });
}

export function ImportSound({ lane, showText = false }: { lane?: number; showText?: boolean }) {
  const { player } = useApplication();
  const title = t(showText ? "importAudio" : "importSound");
  if (state.value?.library)
    return (
      <button
        class={showText ? "sound-add primary" : "sound-add"}
        aria-label={title}
        title={title}
        disabled={locked() || trackLocked("audio", lane ?? activeAudioLane.value)}
        onClick={() =>
          action(async () => {
            player.togglePlayback(false);
            const at = player.status.time;
            const asset = await linkSource(true);
            if (asset) await addSound(asset, at, 0, lane);
          })
        }
      >
        <FileAudio />
        {showText && title}
      </button>
    );
  return (
    <label class={"vo-file button sound-add" + (showText ? " primary" : "")} title={title}>
      <FileAudio />
      {showText && title}
      <input
        type="file"
        accept={(runtime.formats ?? basicFormats).audioAccept}
        aria-label={title}
        disabled={locked() || trackLocked("audio", lane ?? activeAudioLane.value)}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (!file) return;
          const at = player.status.time;
          player.togglePlayback(false);
          void action(async () => {
            progress.value = t("importing") + " · " + file.name;
            const q = query();
            q.set("audio", "1");
            q.set("name", file.name);
            if (mediaLanguage.peek()) q.set("mediaLocale", mediaLanguage.peek()!);
            const asset = await readJson<VideoAsset>(
              await fetch(BASE + "/footage?" + q, { method: "POST", body: file }),
            );
            await refresh();
            progress.value = "";
            await addSound(asset, at, 0, lane);
          });
        }}
      />
    </label>
  );
}

export function SoundAssets({ more, monitor }: {
  more(file: string): import("preact").ComponentChildren;
  monitor(asset: VideoAsset, stream: number): void;
}) {
  const { player } = useApplication();
  return (
    <>
      {languageAssets.value
        .filter((a) => a.audio)
        .flatMap((asset) =>
          (asset.streams ?? [{ duration: asset.audioDuration ?? asset.duration }]).map(
            (stream, index) => (
              <div class="source-entry" key={asset.file + index}>
              <button
                class="asset"
                data-source={asset.file}
                data-stream={index}
                data-tip={state.value?.library ? t("barSource") : undefined}
                draggable={!locked() && !asset.offline}
                onDragStart={e => e.preventDefault()}
                disabled={locked()}
                onClick={() =>
                  void action(async () => {
                    if (asset.offline) await linkSource(!!asset.audioOnly, asset.file);
                    else await addSound(asset, player.status.time, index);
                  })
                }
              >
                <span class="thumb voice">{asset.audioOnly ? <Music /> : <AudioLines />}</span>
                <span>
                  <strong>
                    {asset.name}
                    {asset.offline && <span class="danger"> · {lib("offline")}</span>}
                  </strong>
                  <small>
                    {asset.audioOnly ? t("audio") : t("stream") + " " + (index + 1)}{mediaLabel(asset.file)} ·{" "}
                    {time(stream.duration, 2)}
                  </small>
                </span>
                <Plus />
              </button>
              {!asset.offline && <button class="icon monitor-sound" disabled={locked()}
                title={t("sourceMonitor")} data-stream={index}
                aria-label={t("sourceMonitor") + " · " + asset.name + " · " + t("stream") + " " + (index + 1)}
                onClick={() => monitor(asset, index)}><Headphones /></button>}
              {more(asset.file)}
              </div>
            ),
          ),
        )}
    </>
  );
}
