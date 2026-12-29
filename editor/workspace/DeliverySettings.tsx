/** @jsxImportSource preact */
import { DockCard } from "./Dock";
import { DeliveryChapters } from "./DeliveryChapters";
import { chapterContainer } from "../../src/narration/chapters";
import { DeliveryChecks } from "./DeliveryChecks";
import { audioCode, audioLanes, audioTrackAt } from "../../src/narration/lanes";
import { DeliveryHeader } from "./DeliveryLayout";
import { useEffect } from "preact/hooks";
import {
  AudioLines,
  Captions,
  Film,
  Image as ImageIcon,
  ListPlus,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
} from "lucide-preact";
import {
  audioChoices,
  allDeliveryLanguages,
  audioLabel,
  audioModes,
  audioOutputs,
  deliveryResolution,
  deliveryResolutions,
  selectedLanes,
  embeddedSubtitleLabel,
  subtitleCodec,
  subtitleFormats,
  textEncodings,
  outputChannels,
  videoChoices,
  videoLabel,
  type Delivery,
  type Encoding,
} from "../../src/narration/delivery";
import { fastExportPlan } from "../../src/narration/fastExport";
import { requiredForExport } from "../../src/plugins/catalog";
import { runtime, availableLanguages as videoLanguages } from "../plugins/state";
import { availableDelivery, basicFormats, exportDefaults } from "../../src/plugins/media";
import { languageName } from "../../src/narration/model";
import { coverOutput, coverPixels, fitsCover } from "../../src/narration/cover";
import type { CoverFocus } from "../../plugins/cover/src/cover/Export";
import { frameRates, retimes, filters } from "../../src/narration/projectSettings";
import { hardware } from "../narration/hardware";
import { current, locale, projectDefaults, state } from "../narration/studio";
import { OutputFolderPicker } from "./OutputFolderPicker";
import { t } from "../i18n/messages";

import {
  automaticAv1,
  isSoftware,
  encoderChoices,
  encoderName,
  encoderLabel,
  selectedEncoder,
  projectGpus,
  tuningError,
} from "../../src/narration/encoding";
import { AudioEncoding, VideoEncoding, choice, dl, numberField } from "./DeliveryEncoding";
export { dl };
export function deliveryFolder(options: Delivery) {
  return options.folder || state.value?.library?.exportFolder || "output";
}

function hdrOutput(o: Encoding) {
  const settings = current()?.settings ?? state.value?.script.settings;
  const range = runtime.providers.color && settings?.management?.output;
  return (o.managedOutput?.range ?? range ?? "sdr") !== "sdr";
}

export function automaticEncoderLabel(o: Encoding) {
  if (!o.video || o.exportMode !== "simple" || o.manualEncoder || o.encoder !== "cpu") return;
  if (o.container === "mp4" || (o.codec === "av1" && o.container === "mkv"))
    return o.codec === "hevc" ? "HEVC" : videoLabel[o.codec];
}

function hasProjectEncoder() {
  return !!current()?.settings?.codecs?.exportEncoder;
}

export function restoreDelivery(options: Delivery): Delivery {
  const o = availableDelivery(options, !!runtime.hardware, !!runtime.formats);
  const size = current()?.settings ?? projectDefaults;
  if (o.fixedShortEdge && deliveryResolution(size, o.scale).edge !== o.fixedShortEdge) {
    const scale = o.fixedShortEdge / Math.min(size.width, size.height);
    if (scale >= .01 && scale <= 4 && Math.max(size.width, size.height) * scale <= 8192) o.scale = scale;
    else {
      o.scale = 1;
      o.fixedShortEdge = undefined;
    }
  }
  if (!o.exportMode) {
    // Keep the native encoder selected in older custom drafts.
    o.exportMode = "simple";
    o.manualEncoder = !o.preset || o.preset === "custom" || (o.preset === "master" && hasProjectEncoder());
  }
  return o;
}

function defaults(): Encoding {
  const s = current()!.settings ?? projectDefaults;
  return {
    fastStart: true,
    chapters: undefined,
    keyInterval: 0,
    normalize: undefined,
    video: true,
    audio: true,
    burn: true,
    sidecar: "srt",
    container: "mp4",
    ...exportDefaults(s.codecs, !!runtime.hardware, !!runtime.formats),
    bitrate: 0,
    fps: s.exportFps,
    scale: 1,
    fixedShortEdge: undefined,
    audioCodec: "aac",
    audioRate: s.aac ?? 192,
    sampleRate: s.sampleRate,
    channels: 2,
    tuning: undefined,
    decoder: undefined,
    filter: undefined,
    retime: undefined,
    audioMode: undefined,
    lanes: undefined,
    audioQuality: undefined,
    aacCoder: undefined,
    opusMode: undefined,
    opusApplication: undefined,
    compression: undefined,
    embed: false,
    subtitleOffset: undefined,
    textEncoding: undefined,
  };
}

export function initialDelivery(): Delivery {
  const track = current()!;
  const script = state.value!.script;
  const lanes = (count: number) => Array.from({ length: count }, (_, i) => i);
  return {
    ...defaults(),
    exportMode: "simple",
    manualEncoder: hasProjectEncoder(),
    preset: "master",
    name: state.value!.library?.name ?? script.project,
    folder: "",
    language: locale.value,
    hidden: lanes(track.videoCount).filter((i) => script.videoTracks?.[i]?.disabled),
    muted: audioLanes(track.audioCount).filter((i) => audioTrackAt(track, i)?.disabled),
    captions: track.captions && track.captionTrackVisible,
    individual: false,
    scenes: [],
  };
}

export function Settings({
  options: o,
  tab, setTab, focus, setFocus,
  change,
  add,
  pending,
  rendering,
  seconds,
  editing,
  cancel,
  failure,
  hasSource,
}: {
  options: Delivery;
  tab: string;
  setTab: (value: string) => void;
  focus: CoverFocus;
  setFocus: (value: CoverFocus) => void;
  change: (patch: Partial<Delivery>) => void;
  seconds: number;
  editing?: string;
  cancel: () => void;
  add: (update?: boolean) => void;
  pending: boolean;
  rendering: boolean;
  failure: (message: string) => void;
  hasSource: boolean;
}) {
  const track = current()!;
  const s = track.settings ?? projectDefaults;
  const destination = deliveryFolder(o);
  const languages = videoLanguages(track.settings);
  const targets = o.language === allDeliveryLanguages ? languages : [o.language];
  const covers = runtime.cover && (o.covers ?? o.video) ? targets.flatMap(tag => {
    const output = coverOutput(state.value!.script, tag, o.coverOptions);
    return output ? output.outputs.map(size => coverPixels(size, output.resolution)) : [];
  }) : [];
  const oversizedCover = covers.some(size => !fitsCover(size));
  const coverOnly = !!covers.length && !o.video && !o.audio && !(o.captions && o.sidecar !== "off");
  const preset = o.preset ?? "custom";
  const advanced = o.exportMode === "advanced";
  const { audioCodecs, containers, deliveryPresets } = runtime.formats ?? basicFormats;
  const { info, status } = hardware.value;
  const devices = info?.outputs;
  const image = o.video && !audioChoices[o.container].length;
  const audio = o.video && o.audioMode !== "files" ? audioChoices[o.container] : audioCodecs;
  const mode = audioOutputs(o);
  const narration = o.language === allDeliveryLanguages
    ? languages.some((lang) => state.value!.tracks[lang].narration)
    : track.narration;
  const available = audioLanes(track.audioCount, narration);
  const lanes = selectedLanes(o, track.audioCount, narration);
  const gpus = runtime.hardware ? projectGpus(s.codecs) : [];
  const encoders = (container: Encoding["container"]) => encoderChoices(devices ?? [], container, gpus)
    .filter(c => runtime.formats || c.codec === "h264");
  const choices = encoders(o.container);
  const selected = encoderName(o.encoder, o.codec);
  const automatic = automaticEncoderLabel(o.manualEncoder ? { ...o, encoder: "cpu", manualEncoder: false } : o);
  const plan = fastExportPlan(o, s, !!runtime.hardware);
  const caps = selectedEncoder(devices ?? [], o, gpus)?.caps;
  const missing = o.video && (automaticAv1(o)
    ? !choices.some(c => c.codec === "av1" && (!hdrOutput(o) || c.caps.main10))
    : !caps);
  const invalidDepth = o.codec === "av1" && hdrOutput(o) &&
    (o.tuning?.bitDepth === 8 || (!automaticAv1(o) && caps && !caps.main10));
  const error = o.video && (invalidDepth ? "bitDepth" : tuningError(o, caps));
  const noLanes = o.audio && (mode.files || mode.tracks) && !lanes.length;
  const captions =
    o.captions &&
    languages.some((lang) => {
      const tr = state.value!.tracks[lang];
      return (o.language === allDeliveryLanguages || lang === o.language) && tr.cues.length;
    });
  const invalid =
    !o.name.trim() ||
    /[<>:"/\\|?*]/.test(o.name) ||
    (!o.video && !o.audio && !covers.length && (!captions || o.sidecar === "off"));
  useEffect(() => {
    if (gpus?.length === 0 && !isSoftware(o.encoder)) {
      change({ encoder: "cpu", tuning: undefined, bitrate: 0 });
    } else if (o.preset === "master") {
      const { codec, encoder } = defaults();
      const manualEncoder = hasProjectEncoder();
      if (codec !== o.codec || encoder !== o.encoder || manualEncoder !== o.manualEncoder)
        change({ codec, encoder, manualEncoder, tuning: undefined });
    }
  }, [s.codecs?.format, s.codecs?.exportEncoder, gpus?.length, o.encoder]);

  function configure(patch: Partial<Encoding>) {
    const next = { ...o, ...patch };
    if (!videoChoices[next.container].includes(next.codec)) {
      const available = encoders(next.container);
      const preferred = available.find((c) => c.encoder === o.encoder) ?? available[0];
      next.codec = preferred?.codec ?? videoChoices[next.container][0];
      next.encoder = preferred?.encoder ?? "cpu";
    }
    if (next.codec !== o.codec || next.encoder !== o.encoder) {
      next.tuning = undefined;
      next.keyInterval = 0;
      next.bitrate = 0;
    }
    if (!next.video || !subtitleCodec[next.container]) next.embed = false;
    if (!next.video || !chapterContainer(next.container)) next.chapters = undefined;
    if (!next.video && audioOutputs(next).tracks) next.audioMode = "mix";
    if (next.sidecar === "vtt" && next.textEncoding === "utf16le") next.textEncoding = "utf8";
    const allowed =
      next.video && next.audioMode !== "files" ? audioChoices[next.container] : audioCodecs;
    if (image && allowed.length && patch.container) next.audio = true;
    if (next.video && !audioChoices[next.container].length) {
      next.audio = false;
      next.audioMode = undefined;
    } else if (!allowed.includes(next.audioCodec)) next.audioCodec = allowed[0];
    if (next.audioCodec !== o.audioCodec) {
      next.audioQuality = undefined;
      next.compression = undefined;
      next.aacCoder = undefined;
      next.opusMode = undefined;
      next.opusApplication = undefined;
    }
    if (next.audioCodec === "opus" || (next.audioCodec === "mp3" && next.sampleRate > 48000))
      next.sampleRate = 48000;
    change({ ...next, preset: "custom" });
  }
  function applyPreset(id: (typeof deliveryPresets)[number]) {
    const presets: Record<string, Partial<Encoding>> = {
      master: {},
      share: { codec: "h264", encoder: "cpu", bitrate: 8000, sidecar: "off" },
      av1: { container: "mkv", codec: "av1", encoder: "cpu" },
      hevc: { codec: "hevc", encoder: "cpu" },
      gif: {
        container: "gif",
        codec: "gif",
        encoder: "cpu",
        audio: false,
        fps: 15,
        scale: 0.5,
        sidecar: "off",
      },
      archive: { container: "mov", codec: "prores", encoder: "cpu", audioCodec: "pcm_s24le" },
      animation: {
        container: "webp",
        codec: "webp",
        encoder: "cpu",
        audio: false,
        fps: 15,
        scale: 0.5,
        sidecar: "off",
      },
      music: { video: false, audioCodec: "flac", sidecar: "off" },
    };
    if (id === "custom") change({ preset: id });
    else {
      change({ ...defaults(), ...presets[id], preset: id, manualEncoder: id === "master" && hasProjectEncoder() });
      setTab(id === "music" ? "audio" : "video");
    }
  }
  function select<K extends keyof Encoding>(
    key: K,
    title: string,
    choices: readonly Encoding[K][],
    label = (v: Encoding[K]) => String(v),
  ) {
    return (
      <label>
        {title}
        <select
          name={key}
          value={String(o[key])}
          onChange={(e) => configure({ [key]: choices[e.currentTarget.selectedIndex] })}
        >
          {choices.map((value) => (
            <option value={String(value)}>{label(value)}</option>
          ))}
        </select>
      </label>
    );
  }
  const check = (key: "video" | "audio" | "burn", disabled = false) => (
    <label class="dl-check">
      <input
        type="checkbox"
        checked={o[key]}
        disabled={disabled}
        onChange={() => configure({ [key]: !o[key] })}
      />
      {dl(key)}
    </label>
  );
  const resolution = deliveryResolution(s, o.scale);
  const timeline = deliveryResolution(s, 1);
  const resolutions = deliveryResolutions(s, o.scale);
  const pixels = s.width * s.height * o.scale ** 2 * o.fps;
  const videoRate = !o.video
    ? 0
    : o.codec === "prores"
      ? (pixels * 2.36) / 1000
      : image
        ? (pixels * (o.codec === "gif" ? 3 : 0.65)) / 1000
        : plan
          ? plan.bitrate / 1000
          : o.bitrate || (pixels * (o.codec === "h264" ? 0.14 : 0.09)) / 1000;
  const singleRate = !o.audio
    ? 0
    : o.audioCodec.startsWith("pcm") || o.audioCodec === "flac"
      ? (o.sampleRate *
          o.channels *
          (o.audioCodec === "pcm_s24le" ? 24 : o.audioCodec === "flac" ? 10 : 16)) /
        1000
      : o.audioRate;
  const audioRate =
    singleRate * (Number(mode.mix) + (mode.tracks || mode.files ? lanes.length : 0));
  const mb =
    ((seconds * (videoRate + audioRate)) / 8000) * (o.language === allDeliveryLanguages ? languages.length : 1);
  const estimate =
    mb >= 1000
      ? (mb / 1000).toFixed(2) + " GB"
      : mb >= 1
        ? mb.toFixed(1) + " MB"
        : mb > 0
          ? Math.ceil(mb * 1000) + " KB"
          : "—";
  const required = requiredForExport(state.value?.plugins?.missing ?? [], track.settings?.sourceLanguage ?? languages[0],
    o, state.value?.plugins?.motionPlugins, state.value?.plugins?.transitionPlugins);
  const disabled =
    !!required.length || pending || invalid || oversizedCover || missing || !!error || noLanes || (o.individual && !hasSource && !coverOnly);
  return (
    <DockCard name="settings" as="aside" class="card dl-settings">
      <DeliveryHeader name="settings">
        <h2>
          <SlidersHorizontal />
          {dl("settings")}
        </h2>
      </DeliveryHeader>
      <div class="dl-switch" role="group" aria-label={dl("settings")}>
        {[false, true].map((value) => (
          <button
            type="button"
            aria-pressed={advanced === value}
            onClick={() => change({ exportMode: value ? "advanced" : "simple" })}
          >
            {dl(value ? "advancedMode" : "simple")}
          </button>
        ))}
      </div>
      <div class="dl-block dl-preset">
        <label>
          {dl("preset")}
          <div class="dl-choice">
            <Settings2 />
            <select
              name="preset"
              value={preset}
              onChange={(e) => applyPreset(deliveryPresets[e.currentTarget.selectedIndex])}
            >
              {deliveryPresets.map((id) => (
                <option value={id}>{id === "custom" ? t("ps_custom") : dl(id)}</option>
              ))}
            </select>
          </div>
        </label>
      </div>
      <div class="dl-scroll">
        <div class="dl-block dl-file">
          <label>
            {dl("name")}
            <input
              name="filename"
              value={o.name}
              maxLength={120}
              onInput={(e) => change({ name: e.currentTarget.value })}
            />
          </label>
          <div class="dl-folder">
            <span>{dl("folder")}</span>
            <div class="row">
              <input
                readOnly
                aria-label={dl("folder")}
                data-tip={destination}
                value={destination}
              />
              <OutputFolderPicker
                project={state.value?.library ? state.value.script.project : undefined}
                folder={o.folder}
                onSelect={(folder) =>
                  change({ folder: folder === state.value?.library?.exportFolder ? "" : folder })
                }
                onFailure={failure}
              />
              {o.folder && (
                <button class="icon" title={dl("default")} onClick={() => change({ folder: "" })}>
                  <RotateCcw />
                </button>
              )}
            </div>
          </div>
          <label>
            {t("videoLanguage")}
            <select
              name="language"
              value={o.language}
              onChange={(e) => change({ language: e.currentTarget.value as Delivery["language"] })}
            >
              {languages.map((lang) => (
                <option value={lang}>{languageName(lang)}</option>
              ))}
              {languages.length > 1 && <option value={allDeliveryLanguages}>{dl("allLanguages")}</option>}
            </select>
          </label>
        </div>
        {!coverOnly && <DeliveryChecks fps={o.fps} busy={pending || rendering} />}
        <div class="dl-modes">
          <span>{dl("render")}</span>
          {[false, true].map((multi) => (
            <label data-tip={multi ? dl("source") : undefined}>
              <input
                type="radio"
                name="individual"
                disabled={coverOnly}
                checked={multi === o.individual}
                onChange={() => change({ individual: multi, chapters: multi ? undefined : o.chapters })}
              />
              {dl(multi ? "multiple" : "single")}
            </label>
          ))}
        </div>
        <div class="dl-block">
          <nav class="inspector-tabs" role="tablist" aria-label={dl("settings")}>
            {(
              [
                ["video", Film],
                ["audio", AudioLines],
                ["caption", Captions],
                ...(runtime.cover ? [["cvCover", ImageIcon] as const] : []),
              ] as const
            ).map(([key, Icon]) => (
              <button key={key} role="tab" aria-selected={key === tab} onClick={() => setTab(key)}>
                <Icon />
                {t(key)}
              </button>
            ))}
          </nav>
          {tab === "cvCover" && runtime.cover ? (
            <runtime.cover.Delivery mode="settings" advanced={advanced} options={o} change={change} focus={focus} setFocus={setFocus} />
          ) : tab === "video" ? (
            <>
              {check("video")}
              {o.video && (
                <>
                  {select("container", dl("container"), containers, (v) =>
                    v === "mov" ? "QuickTime (MOV)" : v === "webp" ? "WebP" : v.toUpperCase(),
                  )}
                  <label>
                    {dl("encoder")}
                    <select
                      id="delivery-encoder"
                      name="encoder"
                      value={automatic && !o.manualEncoder ? "auto" : selected}
                      disabled={!devices}
                      onChange={(e) => {
                        // Retain the target bitrate and use software if browser encoding fails.
                        if (e.currentTarget.value === "auto")
                          return change({ encoder: "cpu", manualEncoder: false, preset: "custom" });
                        const item = choices.find((c) => c.name === e.currentTarget.value);
                        if (item) configure({ encoder: item.encoder, codec: item.codec, manualEncoder: true });
                      }}
                    >
                      {automatic && <option value="auto">{automatic}</option>}
                      {!caps && missing && (
                        <option value={selected} disabled>
                          {devices ? t("ps_missingDevice") : encoderLabel(o.encoder, o.codec)}
                        </option>
                      )}
                      {choices.map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {status === "loading" && <small role="status">{t("ps_probing")}</small>}
                  {status === "error" && <small role="alert">{t("ps_probeFailed")}</small>}
                  {!o.individual && chapterContainer(o.container) && <DeliveryChapters
                    options={o} seconds={seconds} change={chapters => configure({ chapters })} />}
                  {["mov", "mp4"].includes(o.container) && (
                    <label class="dl-check dl-indent">
                      <input
                        type="checkbox"
                        checked={o.fastStart !== false}
                        onChange={() => configure({ fastStart: o.fastStart === false })}
                      />
                      {dl("fast")}
                    </label>
                  )}
                  <hr />
                  <label>
                    {t("ps_preset")}
                    <select
                      name="scale"
                      class="dl-resolution"
                      value={o.scale === 1 && !o.fixedShortEdge ? "timeline" : String(o.scale)}
                      onChange={(e) => {
                        const item = resolutions[e.currentTarget.selectedIndex - 1];
                        configure({ scale: item?.scale ?? 1, fixedShortEdge: item?.edge });
                      }}
                    >
                      <button type="button"><selectedcontent /></button>
                      <option value="timeline">
                        <span>{dl("resolution")}</span>{" "}<span>{timeline.standard}</span>
                      </option>
                      {resolutions.map(item => (
                        <option key={item.label} value={String(item.scale)}>
                          <span dir="ltr">{item.label}</span>{" "}<span>{item.standard}</span>
                        </option>
                      ))}
                    </select>
                  </label>
                  <div class="dl-pixels">{resolution.label}</div>
                  {select(
                    "fps",
                    t("ps_exportFps"),
                    [...new Set([o.fps, 12, 15, ...frameRates])].sort((a, b) => a - b),
                    (v) => v + " fps",
                  )}
                  {advanced && (
                    <>
                      <h3>{dl("processing")}</h3>
                      {choice(
                        "filter",
                        dl("sourceFilter"),
                        o.filter,
                        [undefined, ...filters],
                        (filter) => configure({ filter }),
                        (v) => (v ? t("ps_" + v) : dl("master") + " · " + t("ps_" + s.filter)),
                      )}
                      {choice(
                        "retime",
                        t("ps_retime"),
                        o.retime,
                        [undefined, ...retimes],
                        (retime) => configure({ retime }),
                        (v) => (v ? t("ps_" + v) : dl("master") + " · " + t("ps_" + s.retime)),
                        t((o.retime ?? s.retime) === "flow" ? "ps_flowNote" : "ps_imageNote"),
                      )}
                    </>
                  )}
                  <VideoEncoding
                    options={o}
                    configure={configure}
                    caps={caps}
                    advanced={advanced}
                  />
                </>
              )}
            </>
          ) : tab === "audio" ? (
            <>
              {check("audio", image)}
              {image && <small>{dl("images")}</small>}
              {o.audio && (
                <>
                  {(advanced || (o.audioMode && o.audioMode !== "mix")) && (
                    <>
                      {choice(
                        "audioMode",
                        dl("audioMode"),
                        o.audioMode ?? "mix",
                        audioModes.filter((m) => o.video || (m !== "tracks" && m !== "mixTracks")),
                        (audioMode) => configure({ audioMode }),
                        (m) => dl("mode_" + m),
                        dl("laneHint"),
                      )}
                      {(mode.files || mode.tracks) && (
                        <>
                          <div class="dl-lanes">
                            {available.map((i) => (
                              <label class="dl-check">
                                <input
                                  type="checkbox"
                                  name="lane"
                                  checked={lanes.includes(i)}
                                  disabled={
                                    o.muted.includes(i) || (o.solo !== undefined && o.solo !== i)
                                  }
                                  onChange={() => {
                                    const chosen = o.lanes ?? available;
                                    configure({
                                      lanes: chosen.includes(i)
                                        ? chosen.filter((n) => n !== i)
                                        : [...chosen, i],
                                    });
                                  }}
                                />
                                {audioCode(i)}
                              </label>
                            ))}
                          </div>
                        </>
                      )}
                    </>
                  )}
                  {select(
                    "audioCodec",
                    dl("audioEncoder"),
                    audio,
                    (v) =>
                      (
                        ({
                          aac: o.video && o.audioMode !== "files" ? "FFmpeg AAC" : "AAC · M4A",
                          aac_adts: "AAC · ADTS (.aac)",
                          mp3: "MP3 · LAME",
                          opus: "Opus · libopus",
                        }) as Record<string, string>
                      )[v] ?? audioLabel[v],
                  )}
                  <AudioEncoding options={o} configure={configure} advanced={advanced} />
                  {select(
                    "sampleRate",
                    t("ps_sampleRate"),
                    o.audioCodec === "opus"
                      ? [48000]
                      : o.audioCodec === "mp3"
                        ? [44100, 48000]
                        : [44100, 48000, 96000],
                    (v) => v + " Hz",
                  )}
                  {select("channels", t("ps_channels"), outputChannels, (v) =>
                    t(v === 1 ? "ps_mono" : "ps_stereo"),
                  )}
                  <details>
                    <summary>{dl("normalize")}</summary>
                    <label class="dl-check">
                      <input
                        type="checkbox"
                        checked={!!o.normalize}
                        onChange={() => configure({ normalize: o.normalize ? undefined : -16 })}
                      />
                      {dl("normalize")}
                    </label>
                    {o.normalize && (
                      <label>
                        {dl("lufs")}
                        <select
                          name="normalize"
                          value={o.normalize}
                          onChange={(e) => configure({ normalize: Number(e.currentTarget.value) })}
                        >
                          {[-24, -23, -18, -16, -14].map((v) => (
                            <option value={v}>{v} LUFS</option>
                          ))}
                        </select>
                      </label>
                    )}
                  </details>
                </>
              )}
            </>
          ) : (
            <>
              <label class="dl-check">
                <input
                  type="checkbox"
                  checked={o.captions}
                  onChange={() => change({ captions: !o.captions })}
                />
                {dl("captions")}
              </label>
              {o.captions && (
                <>
                  {check("burn", !o.video || !captions)}
                  {o.video && subtitleCodec[o.container] && (
                    <label class="dl-check">
                      <input
                        name="embed"
                        type="checkbox"
                        checked={!!o.embed}
                        disabled={!captions}
                        onChange={() => configure({ embed: !o.embed })}
                      />
                      {dl("embed")} · {embeddedSubtitleLabel(o.container)}
                    </label>
                  )}
                  {select("sidecar", dl("sidecar"), subtitleFormats, (v) =>
                    v === "off" ? dl("off") : v.toUpperCase(),
                  )}
                  {advanced && (
                    <>
                      {o.sidecar !== "off" &&
                        choice(
                          "textEncoding",
                          dl("textEncoding"),
                          o.textEncoding ?? "utf8",
                          textEncodings.filter((c) => o.sidecar !== "vtt" || c !== "utf16le"),
                          (textEncoding) => configure({ textEncoding }),
                          (v) =>
                            ({ utf8: "UTF-8", utf8bom: "UTF-8 BOM", utf16le: "UTF-16 LE BOM" })[v],
                        )}
                      {numberField(
                        "subtitleOffset",
                        dl("subtitleOffset"),
                        o.subtitleOffset,
                        -3600000,
                        3600000,
                        (subtitleOffset) => configure({ subtitleOffset }),
                        1,
                        "0",
                        dl("offsetHint"),
                      )}
                    </>
                  )}
                </>
              )}
              {o.captions && !captions && <small>{dl("noCaption")}</small>}
            </>
          )}
        </div>
      </div>
      <footer>
        {required.length ? <small class="danger">{t("pluginMissing")} {required.join(", ")}</small> : error || noLanes ? (
          <small class="danger">
            {noLanes ? dl("noLanes") : dl("invalidTuning") + " · " + dl(String(error))}
          </small>
        ) : oversizedCover ? (
          <small class="danger">{t("cvPixelLimit")}</small>
        ) : invalid ? (
          <small class="danger">{dl("invalid")}</small>
        ) : o.individual && !hasSource && !coverOnly ? (
          <small class="danger">{dl("noSource")}</small>
        ) : (
          missing && devices && (
            <small class="danger">
              {dl("encoder")} · {t("ps_missingDevice")}
            </small>
          )
        )}
        {editing ? (
          <>
            <button onClick={cancel} disabled={pending}>
              {t("cancel")}
            </button>
            <button class="primary dl-update" disabled={disabled} onClick={() => add(true)}>
              {dl("update")}
            </button>
            <button class="dl-add" disabled={disabled} onClick={() => add()}>
              {dl("new")}
            </button>
          </>
        ) : (
          <>
            <div class="dl-size">
              <small>{coverOnly ? t("cvExport") : dl("size")}</small>
              <strong>{coverOnly ? covers.length + " " + t("cvImageCount") : estimate}</strong>
              <small>
                {o.video
                  ? resolution.label + " · " + o.fps + " fps"
                  : o.audio
                    ? audioLabel[o.audioCodec]
                    : coverOnly ? t("cvCoverOnly") : o.sidecar.toUpperCase()}
              </small>
            </div>
            <button class="primary dl-add" data-tip={dl("hint")} disabled={disabled} onClick={() => add()}>
              <ListPlus />
              {dl("add")}
            </button>
          </>
        )}
      </footer>
    </DockCard>
  );
}
