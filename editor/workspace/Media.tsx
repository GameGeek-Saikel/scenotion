/** @jsxImportSource preact */
import { DockCard } from "./Dock";
import { VOICE_LANE } from "../../src/narration/lanes";
import type { VideoAsset } from "../../src/narration/timeline";
import { languageName } from "../../src/narration/model";
import { languageAssets, localImport, mediaLabel, mediaLanguages, owners, visibleMedia } from "../narration/mediaLanguages";
import { runCommand } from "../plugins/extensions";
import { SourceMonitor } from "./SourceMonitor";
import { linkSource } from "./LibraryTools";
import { lib, post } from "./libraryApi";
import { PaneHeader } from "./Layout";
import { useApplication, useDuration, usePreviewSettings, useSharedSettings } from "@scenotion/ui";
import { Dropdown } from "./Controls";
import { ProjectDialog } from "./ProjectDialog";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  SlidersVertical,
  SlidersHorizontal,
  Check,
  ChevronDown,
  Ellipsis,
  Settings2,
  AudioLines,
  Captions,
  ChevronRight,
  FileVideo,
  MonitorPlay,
  Plus,
  Layers,
  LayoutGrid,
  FolderClosed,
  Upload,
  WandSparkles,
  Pencil,
  Mic,
  Film,
} from "lucide-preact";
import { t } from "../i18n/messages";
import {
  action,
  edit,
  current,
  error,
  importVideos,
  locale,
  selected,
  target,
  selectLine,
  state,
  refresh,
  trackLocked,
} from "../narration/studio";
import { NarrationPane, useAddLine } from "../narration/BilingualPane";
import {
  activeVideoLane,
  inspectorLane,
  locked,
  panel,
  openPanel,
  poster,
  time,
  timecode,
  selectedAudio,
  selectedVideo,
  pictureSelection,
} from "./shared";
import { capture, motionNames, movieUrl, thumbnail } from "../narration/sources";
import { sourceName, useSequence } from "./sequence";
import { ImportSound, SoundAssets } from "./Audio";
import { basicFormats } from "../../src/plugins/media";
import { ClipEditor, AudioEditor } from "./ClipEditor";
import { lazy, Suspense } from "preact/compat";
import { ids } from "../../src/plugins/catalog";
import { motionPrefix, projectMotion } from "../../src/motion/project";
import { inspectorProps } from "../narration/studio";
import { enabled, runtime, unavailableMotion } from "../plugins/state";
import { CaptionEditor } from "./CaptionEditor";

export function ImportVideo() {
  const formats = runtime.formats ? "MP4 · MOV · WebM · MKV · AVI · MXF · TS · …" : "MP4 · H.264 / AAC";
  if (state.value?.library)
    return (
      <button
        class="primary"
        disabled={locked()}
        aria-label={t("importVideo")}
        data-tip={t("importVideo") + " · " + lib("link") + "\n" + formats}
        onClick={() =>
          action(async () => {
            await linkSource(false);
          })
        }
      >
        <Upload />
        {t("importVideo")}
      </button>
    );
  return (
    <label class="vo-file button primary" data-tip={formats}>
      <Upload />
      {t("importVideo")}
      <input
        type="file"
        disabled={locked()}
        multiple
        aria-label={t("importVideo")}
        accept={(runtime.formats ?? basicFormats).videoAccept}
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          if (files.length) void action(() => importVideos(files));
          e.currentTarget.value = "";
        }}
      />
    </label>
  );
}

const assetTabs = [
  ["all", LayoutGrid],
  ["video", FileVideo],
  ["motion", Layers],
  ["audio", AudioLines],
  ["caption", Captions],
  ["voice", Mic],
] as const;

const MotionEditor = lazy(() => import("../plugins/MotionEditor"));

function Assets({ more }: { more(file: string): import("preact").ComponentChildren }) {
  const { add, allVideo: video, lengthOf } = useSequence();
  const addCaption = useAddLine();
  const [filter, setFilter] = useState("all");
  const [source, showSource] = useState<{ asset: VideoAsset; stream?: number }>();
  const [motion, editMotion] = useState<string>();
  const [startMath, setMath] = useState(!enabled(ids.three));
  const track = current();
  const data = state.value;
  const clips = track?.clips ?? [];
  const used = new Set(video.map((c) => c.source));
  const motions = motionNames().filter(name => visibleMedia(name)).sort(
    (a, b) =>
      Number(used.has(b)) - Number(used.has(a)) ||
      Number(b.startsWith("local/")) - Number(a.startsWith("local/")),
  );
  const voices = clips.filter((c) => c.take);
  const show = (type: string) => filter === "all" || filter === type;
  const open = (id: string, voice = false) => {
    if (locked()) return;
    selectLine(id, locale.value, voice);
    openPanel(voice ? "voice" : "script");
  };
  return (
    <>
      <PaneHeader name="materials">
        <h2><FolderClosed />{t("materials")}</h2>
        {filter === "caption" ? (
          <button class="primary asset-action" title={t("addCaption")} aria-label={t("addCaption")}
            disabled={locked()} onClick={async () => {
              await addCaption();
              if (!error.value) openPanel("script");
            }}><Plus />{t("addCaption")}</button>
        ) : filter === "voice" ? (
          <button class="asset-action" title={t("voiceSettings")} aria-label={t("voiceSettings")}
            disabled={locked()} onClick={() => openPanel("voice")}><Mic />{t("voiceSettings")}</button>
        ) : filter === "motion" && (enabled(ids.three) || enabled(ids.math)) ? (
          <div class="motion-start">
            {enabled(ids.three) && enabled(ids.math) && <select name="motionStart" aria-label={t("motionStart")}
              value={startMath ? "math" : "three"} onChange={e => setMath(e.currentTarget.value === "math")}>
              <option value="three">3D</option>
              <option value="math">{t("motionMath")}</option>
            </select>}
            <button class="primary asset-action" data-new-motion title={t("motionNew")} aria-label={t("motionNew")}
              disabled={locked()} onClick={() => editMotion("")}><Plus />{t("motionNew")}</button>
          </div>
        ) : (
          <div class="import-tools">
            {filter === "audio" ? <ImportSound showText /> : <ImportVideo />}
            {mediaLanguages.value.length > 1 && <Dropdown name="import-options" role="menu" align="end"
              label={t("compareImport") + " · " + (localImport.value ? languageName(locale.value) : t("compareCommon"))}
              disabled={locked()} trigger={<>{localImport.value && <span>{languageName(locale.value)}</span>}<ChevronDown /></>}>
              <small>{t("compareImport")}</small>
              {[false, true].map(local => <button key={String(local)} role="menuitemradio" aria-checked={localImport.value === local}
                data-import={local ? "local" : "shared"} onClick={() => localImport.value = local}>
                {local ? languageName(locale.value) : t("compareCommon")}{local === localImport.value && <Check />}
              </button>)}
            </Dropdown>}
          </div>
        )}
      </PaneHeader>
      <div class="asset-tabs" role="group" aria-label={t("materials")}>
        {assetTabs.map(([key, Icon]) => (
          <button
            key={key}
            aria-label={t(key)}
            title={t(key)}
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
          >
            <Icon />
            {t(key)}
          </button>
        ))}
      </div>
      {source && <SourceMonitor {...source} allVideo={video} close={() => showSource(undefined)} />}
      {motion !== undefined && <Suspense fallback={null}>
        <MotionEditor id={motion} startMath={startMath} close={() => editMotion(undefined)} />
      </Suspense>}
      <div class="asset-list">
        {[
          ...(show("video")
            ? languageAssets.value.filter(a => !a.audioOnly).map(a => a.file)
            : []),
          ...(show("motion")
            ? motions.filter(
                (name) => filter === "motion" || used.has(name) || name.startsWith("local/") || name.startsWith(motionPrefix),
              )
            : []),
        ].map((name) => {
          const file = name.endsWith(".mp4");
          const still = thumbnail(name, file ? "" : locale.value);
          const length = lengthOf(name);
          const label = file ? t("video") : t("motion");
          const title = sourceName(name);
          const asset = file && data ? data.videos.find(v => v.file === name) : undefined;
          return (
            <div class="source-entry" key={name}>
              <button
                class="asset source"
                disabled={locked()}
                draggable={!locked() && !asset?.offline}
                data-source={name}
                data-tip={title + " · " + t("assetHint") + (asset && data?.library ? "\n" + t("barSource") : "")}
                onDragStart={e => e.preventDefault()}
                onClick={() =>
                  asset?.offline
                    ? action(async () => {
                        await linkSource(false, name);
                      })
                    : add(name)
                }
              >
                <span class="thumb video">
                  {still ? (
                    <img draggable={false} src={still} alt="" />
                  ) : file ? (
                    <video
                      src={movieUrl(data!.script.project, name) + "#t=0.01"}
                      onLoadedData={(e) => capture(name, "", e.currentTarget)}
                      muted
                      preload="metadata"
                    />
                  ) : !track?.video && video.length === 1 && used.has(name) && poster.value ? (
                    <img draggable={false} src={poster.value} alt="" />
                  ) : (
                    <Layers />
                  )}
                </span>
                <span>
                  <strong>
                    {title}
                    {asset?.offline && <span class="danger"> · {lib("offline")}</span>}
                  </strong>
                  <small>
                    {label}{mediaLabel(name)}
                    {length > 0 && " · " + time(length, 2)}
                  </small>
                </span>
                <Plus />
              </button>
              {name.startsWith(motionPrefix) && !("kind" in (projectMotion(name, state.value?.script) ?? {})) &&
                <button class="icon open-source" disabled={locked()}
                title={t("motionEdit")} aria-label={t("motionEdit") + " · " + title}
                data-edit-motion={name} onClick={() => editMotion(name.slice(motionPrefix.length))}><Pencil /></button>}
              {asset && !asset.offline && <button class="icon open-source" title={t("sourceMonitor")}
                aria-label={t("sourceMonitor") + " · " + title} disabled={locked()}
                onClick={() => runCommand("source.open", () => showSource({ asset }))}><MonitorPlay /></button>}
              {more(name)}
            </div>
          );
        })}
        {filter === "video" && !languageAssets.value.some(v => !v.audioOnly) && (
          <div class="empty">
            <FileVideo />
            {t("noVideo")}
          </div>
        )}
        {filter === "motion" && (
          <p class="motion-path">
            {t("motionFiles")} · src/motions/{data?.script.project}/
          </p>
        )}
        {show("audio") && <SoundAssets more={more} monitor={(asset, stream) => runCommand("source.open", () => showSource({ asset, stream }))} />}
        {show("caption") &&
          clips.map((clip, i) => (
            <button
              key={"c" + clip.id}
              class="asset"
              disabled={locked()}
              onClick={() => open(clip.id)}
              title={clip.text}
            >
              <span class="thumb caption">
                <Captions />
              </span>
              <span>
                <strong>{clip.text || t("missingText")}</strong>
                <small>
                  {t("caption")} {String(i + 1).padStart(2, "0")} · {time(clip.captionStart, 2)} –{" "}
                  {time(clip.captionEnd, 2)}
                </small>
              </span>
              <ChevronRight />
            </button>
          ))}
        {show("voice") &&
          voices.map((clip, i) => (
            <button
              class="asset"
              key={"v" + clip.id}
              disabled={locked()}
              onClick={() => open(clip.id, true)}
            >
              <span class="thumb voice">
                <AudioLines />
              </span>
              <span>
                <strong>
                  {clip.text || (data?.footage ? t("sourceAudio") : t("take") + " " + (i + 1))}
                </strong>
                <small>
                  {t("voice")} {i + 1} · {time(clip.end - clip.start, 2)}
                </small>
              </span>
              <ChevronRight />
            </button>
          ))}
        {filter === "caption" && !clips.length && <p class="empty">{t("noCaption")}</p>}
        {filter === "voice" && !voices.length && <p class="empty">{t("noVoice")}</p>}
      </div>
    </>
  );
}

type MediaMenu = { file: string; x: number; y: number };
function SourceActions({ menu, close }: { menu: MediaMenu; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const data = state.value;
  const asset = data?.videos.find((v) => v.file === menu.file);
  useLayoutEffect(() => {
    const pop = ref.current;
    if (!pop) return;
    pop.showPopover();
    pop.style.left = Math.max(4, Math.min(menu.x, innerWidth - pop.offsetWidth - 4)) + "px";
    pop.style.top = Math.max(4, Math.min(menu.y, innerHeight - pop.offsetHeight - 4)) + "px";
    pop.querySelector("button")?.focus();
  }, [menu]);
  if (!data) return null;
  const owner = owners.value.get(menu.file) ?? "*";
  return (
    <div
      class="dropdown source-actions"
      ref={ref}
      popover="auto"
      aria-label={sourceName(menu.file)}
      onToggle={(e) => {
        if (!e.currentTarget.matches(":popover-open")) close();
      }}
      onClick={close}
    >
      {mediaLanguages.value.length > 1 && <>
        <small>{t("compareAssign")}</small>
        {["*", ...mediaLanguages.value].map(tag => <button key={tag} type="button" role="menuitemradio"
          data-media-locale={tag} aria-checked={owner === tag} disabled={locked()}
          onClick={() => void action(() => edit(script => {
            (script.mediaLocales ??= {})[menu.file] = tag;
          }))}>{tag === "*" ? t("compareCommon") : languageName(tag) + " · " + tag}</button>)}
      </>}
      {data.library && asset && <button
        disabled={locked()}
        data-tip={asset.originalPath}
        onClick={() =>
          action(async () => {
            await linkSource(!!asset.audioOnly, asset.file);
          })
        }
      >
        {lib("relink")}
      </button>}
      {data.library && asset?.originalPath && !asset.collected && (
        <button
          disabled={locked() || asset.offline}
          onClick={() =>
            action(async () => {
              await post(
                "/collect?" +
                  new URLSearchParams({ project: data.script.project, file: asset.file }),
                {},
              );
              await refresh();
            })
          }
        >
          {lib("collect")}
        </button>
      )}
    </div>
  );
}

export function Media() {
  const [menu, show] = useState<MediaMenu>();
  return (
    <DockCard name="materials" class="card library">
      {menu && <SourceActions menu={menu} close={() => show(undefined)} />}

      <Assets more={file => (mediaLanguages.value.length > 1 || (state.value?.library && state.value.videos.some(v => v.file === file))) &&
        <button type="button" class="icon source-more" disabled={locked()} title={lib("more")} aria-haspopup="menu"
          aria-label={lib("more") + " · " + sourceName(file)} onClick={e => {
            const rect = e.currentTarget.getBoundingClientRect();
            show({ file, x: rect.right, y: rect.bottom });
          }}><Ellipsis /></button>} />

    </DockCard>
  );
}

function ProjectSummary() {
  const { project } = useApplication();
  const { size } = useSharedSettings();
  const { fps } = usePreviewSettings();
  const frames = useDuration();
  const [settings, show] = useState(false);
  return <div class="project-summary">
    <div class="row"><strong>{state.value?.library?.name ?? project.name}</strong>
      <button class="icon" title={t("projectSettings")} disabled={locked()} onClick={() => show(true)}><Settings2 /></button>
    </div>
    <dl>
      <dt>{t("dl_resolution")}</dt><dd>{size.width} × {size.height}</dd>
      <dt>{t("ps_fps")}</dt><dd>{fps} fps</dd>
      <dt>{t("dl_duration")}</dt><dd>{timecode(frames, fps)}</dd>
    </dl>
    {settings && <ProjectDialog close={() => show(false)} />}
  </div>;
}

export function Inspector() {
  const active = panel.value;
  const language = locale.value;
  const { allVideo, originals } = useSequence();
  const picture = allVideo.find((c) => c.id === pictureSelection());
  const sound =
    active === "original"
      ? originals.find((c) => c.id === selectedAudio.value)
      : picture && originals.find((c) => c.videoId === picture.id);
  const line = active === "script" || active === "voice" ? target() : undefined;
  const lockedPicture = !!picture && (trackLocked("video", picture.lane ?? 0) ||
    unavailableMotion(picture.source, state.value?.script));
  const sealed = {
    video: lockedPicture,
    effects: lockedPicture,
    original: !!sound && trackLocked("audio", sound.lane ?? 0),
    script: trackLocked("caption"),
    voice: trackLocked("audio", VOICE_LANE),
  };
  const tabs = [
    ["video", "video", Film, !!picture],
    ["original", "audio", AudioLines, !!sound],
    ["effects", "effects", WandSparkles, !!picture],
    ["script", "caption", Captions, active === "script" || !!line?.text],
    ["voice", "voice", Mic, active === "voice" || !!line?.take],
  ] as const;
  const visible = tabs.filter((tab) => tab[3]);
  const Mixer = runtime.mixer;
  const VideoTrackInspector = runtime.videoTracks?.Inspector;
  const lane = inspectorLane.value;
  const track = current();
  if (active === "transition" && runtime.effects) {
    const TransitionInspector = runtime.effects.Inspector;
    return <DockCard name="inspector" class="card properties">
      <PaneHeader name="inspector"><h2><WandSparkles />{t("fxTransition")}</h2></PaneHeader>
      <TransitionInspector key={language} />
    </DockCard>;
  }
  if (active === "videoTrack" && VideoTrackInspector && track && lane < track.videoCount)
    return (
      <DockCard name="inspector" class="card properties track-video">
        <PaneHeader name="inspector">
          <h2><Layers />{t(lane < 0 ? "vtBus" : "videoTrack")}</h2>
          {lane >= 0 && <small>V{lane + 1}</small>}
        </PaneHeader>
        <Suspense fallback={null}><VideoTrackInspector key={lane} lane={lane} /></Suspense>
      </DockCard>
    );
  if (active === "mixer" && Mixer && track && (lane === VOICE_LANE ? track.narration : lane < track.audioCount))
    return (
      <DockCard name="inspector" class="card properties track-mixer">
        <PaneHeader name="inspector">
          <h2>
            <SlidersVertical />
            {t("mx_mixer")}
          </h2>
          {lane === -1 && <small>{t("mx_bus")}</small>}
          <div class="grow" />
        </PaneHeader>
        <Suspense fallback={null}><Mixer key={language} {...inspectorProps(lane)} /></Suspense>
      </DockCard>
    );
  if (active === "inspector" || active === "mixer" || active === "videoTrack" || !visible.length) return (
    <DockCard name="inspector" class="card properties">
      <PaneHeader name="inspector"><h2><SlidersHorizontal />{t("inspector")}</h2></PaneHeader>
      <ProjectSummary />
    </DockCard>
  );
  return (
    <DockCard name="inspector" class="card properties">
      <PaneHeader name="inspector">
        <h2>
          <SlidersHorizontal />
          {t("inspector")}
        </h2>
        <div class="grow" />
      </PaneHeader>
      {visible.length > 0 && (
        <div class="inspector-tabs" role="group" aria-label={t("inspector")}>
          {visible.map(([id, label, Icon]) => (
            <button
              key={id}
              data-tab={id}
              aria-pressed={active === id}
              disabled={locked() || sealed[id]}
              title={t(label)}
              onClick={() => {
                if (id === active) return;
                if (id === "original" && sound) selectedAudio.value = sound.id;
                if ((id === "video" || id === "effects") && picture) {
                  activeVideoLane.value = picture.lane ?? 0;
                  selectedVideo.value = picture.id;
                }
                openPanel(id);
              }}
            >
              <Icon />
              {t(label)}
            </button>
          ))}
        </div>
      )}
      <div
        class="detail"
        inert={active !== "transition" && sealed[active]}
        key={active + selected.value}
      >
        {active === "video" || active === "effects" ? (
          <ClipEditor effects={active === "effects"} />
        ) : active === "original" ? (
          <AudioEditor />
        ) : active === "script" ? (
          <CaptionEditor />
        ) : (
          <NarrationPane tab="voice" voiceOnly />
        )}
      </div>
    </DockCard>
  );
}
