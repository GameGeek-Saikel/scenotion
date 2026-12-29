/** @jsxImportSource preact */
import { AudioLines, FileVideo, Plus, Upload } from "lucide-preact";
import { useApplication } from "@scenotion/ui";
import type { VideoAsset } from "../../../../src/narration/timeline";
import { basicFormats } from "../../../../src/plugins/media";
import { t } from "../../../../editor/i18n/messages";
import { BASE, footageUrl, readJson } from "../../../../editor/narration/api";
import { action, progress, query, refresh, state } from "../../../../editor/narration/studio";
import { capture, movieUrl } from "../../../../editor/narration/sources";
import { addSound } from "../../../../editor/workspace/Audio";
import { linkSource } from "../../../../editor/workspace/LibraryTools";
import { audioPlacement } from "../../../../editor/workspace/sequence";
import { locked, time } from "../../../../editor/workspace/shared";
import { runtime } from "../../../../editor/plugins/state";

export function AssetPicker({ kind, file, select }: {
  kind: "picture" | "audio" | "soundtrack";
  file?: string;
  select(value?: string): void;
}) {
  const { player } = useApplication();
  const studio = state.value!;
  const audio = kind !== "picture";
  const files = studio.videos.filter(v => audio ? v.audio : !v.audioOnly);
  const asset = files.find(v => v.file === file);
  const title = t(audio ? "importSound" : "importVideo");
  const formats = runtime.formats ?? basicFormats;
  const src = asset && !asset.offline ? movieUrl(studio.script.project, asset.file) : undefined;
  async function upload(file: File) {
    const q = query();
    if (audio) q.set("audio", "1");
    q.set("name", file.name);
    const result = await readJson<VideoAsset>(await fetch(BASE + footageUrl(q), { method: "POST", body: file }));
    await refresh();
    select(result.file);
  }
  return <div class="sb-asset">
    <div class="sb-asset-line">
      {audio ? <AudioLines /> : <FileVideo />}
      <select name={kind} aria-label={t("sb_" + kind)} value={file ?? ""}
        onChange={e => select(e.currentTarget.value || undefined)}>
        <option value="">{t("sb_" + kind)}</option>
        {files.map(item => <option key={item.file} value={item.file} disabled={item.offline}>
          {item.name} · {item.offline ? t("lib_offline") : time(item.duration, 1)}
        </option>)}
      </select>
      {studio.library ? <button type="button" title={title} class="icon" disabled={locked()}
        onClick={() => action(async () => {
          const asset = await linkSource(audio);
          if (asset) select(asset.file);
        })}><Upload /></button> :
        <label class="vo-file button" title={title}><Upload />
          <input type="file" aria-label={title} disabled={locked()}
            accept={audio ? formats.audioAccept : formats.videoAccept}
            onChange={e => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) void action(() => upload(file));
            }} />
        </label>}
    </div>
    {src && asset && (audio ? <>
      <audio key={src} controls preload="metadata" src={src} aria-label={asset.name} />
      <button class="sb-place" disabled={locked()} type="button" onClick={() => action(async () => {
        const start = player.status.time;
        const lane = audioPlacement()(start, asset.audioDuration ?? asset.duration);
        await addSound(asset, start, 0, lane, undefined, kind === "soundtrack" ? "music" : "sfx");
        progress.value = t("sbPlaced") + " · A" + (lane + 1) + " · " + time(start, 2);
      })}><Plus />{t("sbPlace")}</button>
    </> : <video key={src} controls playsInline preload="metadata" src={src + "#t=0.01"}
      aria-label={asset.name} onLoadedData={event => capture(asset.file, "", event.currentTarget)} />)}
    {asset?.offline && <small>{t("lib_offline")} · {asset.name}</small>}
  </div>;
}
