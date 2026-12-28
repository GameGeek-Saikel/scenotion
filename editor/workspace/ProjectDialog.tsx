/** @jsxImportSource preact */
import { lazy, Suspense } from "preact/compat";
import { ids } from "../../src/plugins/catalog";
import { playbackFormat, proxyFormats, proxyLabels } from "../../src/narration/projectSettings";
import { enabled, runtime } from "../plugins/state";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { useApplication } from "@scenotion/ui";
import { loudnessTargetRange, targetFor, standards } from "../../src/narration/audioModel";
import { videoLanguages, setCaptionText, type Localized, type TranslationState } from "../../src/narration/model";
import {
  Cpu,
  X,
  Monitor,
  AudioLines,
  Scan,
  Clapperboard,
  Languages,
  HardDrive,
  Palette,
  Mic,
  Subtitles,
} from "lucide-preact";
import {
  filters,
  fits,
  retimes,
  sizes,
  frameRates,
  type ProjectSettings,
} from "../../src/narration/projectSettings";
import { action, edit, state, projectDefaults, error, busy } from "../narration/studio";
import { t } from "../i18n/messages";
import { locked } from "./shared";
import { dismissBackdrop } from "./Controls";

const ImportTranslations = lazy(() => import("../../plugins/cliff/src/ImportTranslations"));
const pages = [
  ["ps_format", Clapperboard],
  ["ps_monitor", Monitor],
  ["ps_local", Languages],
  ["ps_cache", HardDrive],
  ["ps_image", Scan],
  ["ps_color", Palette],
  ["ps_captureTab", Mic],
  ["ps_loudness", AudioLines],
  ["ps_subtitles", Subtitles],
  ["ps_uiLanguages", Languages],
  ["ps_codecs", Cpu],
] as const;

export function ProjectDialog({ close, initialPage = "ps_format" }: {
  close: () => void;
  initialPage?: typeof pages[number][0];
}) {
  const library = state.value?.library;
  const dialog = useRef<HTMLDialogElement>(null);
  const { player, project } = useApplication();
  const [draft, setDraft] = useState<ProjectSettings>(projectDefaults);
  const [targetInput, setTargetInput] = useState(() => String(targetFor(projectDefaults)));
  const snapshot = useRef(state.value);
  const [page, show] = useState(initialPage);
  const [captions, setCaptions] = useState<Localized<boolean>>({});
  const pending = useRef<Record<string, Record<string, { value: string; status?: TranslationState }>>>({});
  const [uploading, setUploading] = useState(false);
  const [custom, setCustom] = useState(false);
  const ColorSettings = runtime.providers.color?.settings;
  const CodecPanel = runtime.hardware?.CodecPanel;
  const VideoSettings = runtime.providers.video?.settings;
  function reset(saved = false) {
    const script = state.value?.script;
    const settings = saved ? script?.settings : undefined;
    const localSettings = saved ? settings : draft;
    const localLanguages = videoLanguages(localSettings);
    const workflows = { ...localSettings?.workflows };
    if (saved)
      for (const tag of localLanguages) workflows[tag] ??= script?.workflow ?? "script";
    const s: ProjectSettings = {
      regions: localSettings?.regions,
      uiMessages: localSettings?.uiMessages,
      ...projectDefaults,
      zoom: 100,
      // Existing projects without a proxy setting play their originals.
      proxy: settings ? settings.proxy ?? 0 : projectDefaults.proxy,
      cacheMode: settings?.proxy ? "manual" : projectDefaults.cacheMode,
      cacheMB: 0,
      space: "srgb",
      outputSpace: "auto",
      lut: "none",
      lutMix: 100,
      capture: "auto",
      pcm: "pcm_s16le",
      bitrate: 128,
      aac: 192,
      minChars: 4,
      maxChars: 42,
      linesPerCue: 2,
      ...settings,
      languages: localLanguages,
      sourceLanguage: localSettings?.sourceLanguage ?? localLanguages[0],
      workflows,
      standard: settings?.standard ?? "BS.1770-4",
      target: targetFor(settings),
    };
    setDraft(s);
    setTargetInput(String(targetFor(s)));
    if (saved) setCaptions(script?.captions ?? {});
    setCustom(false);
  }
  const format = draft.width + " × " + draft.height;
  const formats = sizes.map((size) => size.join(" × "));
  const customSize = custom || !formats.includes(format);
  const patch = (update: Partial<ProjectSettings>) => setDraft(previous => ({ ...previous, ...update }));
  const hints: Partial<Record<keyof ProjectSettings, string>> = {
    fit: "ps_imageNote",
    filter: "ps_imageNote",
    retime: draft.retime === "flow" ? "ps_flowNote" : "ps_imageNote",
    proxy: "ps_cacheNote",
    cacheMB: "ps_ramHint",
    lut: "ps_managedLut",
    capture: "ps_captureNote",
    pcm: "ps_captureNote",
    standard: "ps_audioNote",
    minChars: "ps_subtitleNote",
    maxChars: "ps_subtitleNote",
    linesPerCue: "ps_subtitleNote",
  };
  const select = (
    key: keyof ProjectSettings,
    values: readonly (string | number)[],
    labels?: string[],
  ) => (
    <label data-tip={hints[key] && t(hints[key]!)}>
      {t("ps_" + key)}
      <select
        name={key}
        value={String(draft[key])}
        onChange={(e) => {
          const value = e.currentTarget.value;
          patch({ [key]: typeof draft[key] === "number" ? Number(value) : value });
        }}
      >
        {values.map((value, i) => (
          <option key={value} value={value}>
            {labels?.[i] ?? (typeof value === "string" ? t("ps_" + value) : value)}
          </option>
        ))}
      </select>
    </label>
  );
  const numeric = (key: keyof ProjectSettings, min: number, max: number, step = 1) => (
    <label data-tip={hints[key] && t(hints[key]!)}>
      {t("ps_" + key)}
      <input
        type="number"
        name={key}
        min={min}
        max={max}
        step={step}
        required
        value={String(draft[key] ?? "")}
        onInput={(e) => patch({ [key]: e.currentTarget.valueAsNumber })}
        onBlur={(e) => {
          const n = e.currentTarget.valueAsNumber;
          patch({
            [key]: Number.isFinite(n)
              ? Math.max(min, Math.min(max, Math.round(n / step) * step))
              : min,
          });
        }}
      />
    </label>
  );
  const rates = (value: number) =>
    frameRates.includes(value) ? frameRates : [value, ...frameRates];
  useLayoutEffect(() => {
    player.togglePlayback(false);
    reset(true);
    dialog.current?.showModal();
  }, []);
  return (
    <>
      <dialog
        onClose={close}
        ref={dialog}
        class="project-dialog"
        aria-label={t("projectSettings")}
        onClick={dismissBackdrop}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (locked() || uploading) return;
            if (
              !draft.width ||
              !draft.height ||
              draft.width % 2 ||
              draft.height % 2 ||
              draft.width < 64 ||
              draft.height < 64 ||
              draft.width > 8192 ||
              draft.height > 8192
            ) {
              show("ps_format");
              error.value = t("ps_dimensionError");
              return;
            }
            if (draft.minChars! > draft.maxChars!) {
              show("ps_subtitles");
              error.value = t("ps_limitError");
              return;
            }
            const input = targetInput.trim().replace(/^−/, "-").replace(",", ".");
            const target = Number(input);
            const [min, max] = loudnessTargetRange;
            if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(input) || target < min || target > max) {
              show("ps_loudness");
              error.value = t("ps_targetRange");
              return;
            }
            void action(async () => {
              await edit((script) => {
                const updated: ProjectSettings = { ...draft, target };
                if (!CodecPanel) {
                  updated.codecs = script.settings?.codecs;
                  updated.cacheMB = script.settings?.cacheMB;
                }
                if (!ColorSettings) {
                  updated.management = script.settings?.management;
                  updated.space = script.settings?.space;
                  updated.outputSpace = script.settings?.outputSpace;
                  updated.lut = script.settings?.lut;
                  updated.lutMix = script.settings?.lutMix;
                  updated.cube = script.settings?.cube;
                  updated.cubeName = script.settings?.cubeName;
                }
                if (!runtime.audio) {
                  updated.standard = script.settings?.standard;
                  updated.target = script.settings?.target;
                }
                if (!runtime.providers.video) {
                  updated.workflows = script.settings?.workflows;
                  updated.languages = script.settings?.languages;
                  updated.sourceLanguage = script.settings?.sourceLanguage;
                }
                for (const [locale, texts] of Object.entries(pending.current)) {
                  if (!updated.languages?.includes(locale)) continue;
                  for (const line of script.lines) if (Object.hasOwn(texts, line.id)) {
                    const { value, status } = texts[line.id];
                    setCaptionText(line, locale, value, updated.sourceLanguage ?? videoLanguages(updated)[0], status);
                  }
                }
                script.settings = updated;
                script.captions = captions;
              }, snapshot.current!);
              dialog.current?.close();
            });
          }}
        >
          <header>
            <h2>
              {t("projectSettings")} · {library?.name ?? project.name}
            </h2>
            <button
              type="button"
              class="icon"
              title={t("close")}
              onClick={() => dialog.current?.close()}
            >
              <X />
            </button>
          </header>
          <div class="project-options">
            <nav role="tablist" aria-orientation="vertical">
              {pages.map(([name, Icon]) =>
                (name === "ps_codecs" && (library || !CodecPanel)) ||
                (name === "ps_uiLanguages" && !enabled(ids.ui)) || (name === "ps_local" && !VideoSettings) || (name === "ps_color" && !ColorSettings) ||
                (name === "ps_loudness" && !runtime.audio) ? null : (
                <button
                  type="button"
                  role="tab"
                  aria-selected={page === name}
                  data-tip={
                    name === "ps_local"
                      ? library
                        ? "Media/ · Exports/"
                        : "voiceover/ · output/"
                      : undefined
                  }
                  key={name}
                  onClick={() => show(name)}
                >
                  <Icon />
                  {t(name)}
                </button>
              ))}
            </nav>
            <div role="tabpanel" key={page}>
              {page === "ps_format" && (
                <section>
                  <h3>
                    <Clapperboard />
                    {t("ps_format")}
                  </h3>
                  <label>
                    {t("ps_preset")}
                    <select
                      name="preset"
                      value={customSize ? "" : format}
                      onChange={(e) => {
                        const pair = sizes[formats.indexOf(e.currentTarget.value)];
                        setCustom(!pair);
                        if (pair) patch({ width: pair[0], height: pair[1] });
                      }}
                    >
                      {formats.map((label) => (
                        <option key={label}>{label}</option>
                      ))}
                      <option value="">{t("ps_custom")}</option>
                    </select>
                  </label>
                  <div class="dimensions">
                    {(["width", "height"] as const).map((key) => (
                      <label key={key}>
                        {t("ps_" + key)}
                        <input
                          required
                          disabled={!customSize}
                          type="number"
                          name={key}
                          min={64}
                          max={8192}
                          step={2}
                          value={draft[key] || ""}
                          onInput={(e) => {
                            setCustom(true);
                            patch({ [key]: Number(e.currentTarget.value) });
                          }}
                        />
                      </label>
                    ))}
                  </div>
                  {select("fps", rates(draft.fps))}
                  {select("exportFps", rates(draft.exportFps))}
                </section>
              )}
              {page === "ps_image" && (
                <section>
                  <h3>
                    <Scan />
                    {t("ps_image")}
                  </h3>
                  {select("fit", fits)}
                  {numeric("zoom", 10, 500)}
                  {select("filter", filters)}
                  {select("retime", retimes)}
                </section>
              )}
              {page === "ps_monitor" && (
                <section>
                  <h3>
                    <Monitor />
                    {t("preview")}
                  </h3>
                  {select("quality", [1, 0.5, 0.25], ["100%", "50%", "25%"])}
                  <label>
                    {t("ps_background")}
                    <input
                      name="background"
                      type="color"
                      value={draft.background}
                      onInput={(e) => patch({ background: e.currentTarget.value })}
                    />
                  </label>
                  <div class="dimensions">
                    {(["guides", "grid"] as const).map((key) => (
                      <label key={key}>
                        <input
                          name={key}
                          type="checkbox"
                          checked={draft[key]}
                          onChange={(e) => patch({ [key]: e.currentTarget.checked })}
                        />
                        {t("ps_" + key)}
                      </label>
                    ))}
                  </div>
                </section>
              )}
              {page === "ps_local" && VideoSettings && state.value && (
                <Suspense fallback={null}><VideoSettings studio={state.value} draft={draft} setDraft={setDraft}
                  importCaptions={(tag, messages, statuses) => {
                    const rows = pending.current[tag] ??= {};
                    for (const [id, value] of Object.entries(messages)) rows[id] = { value, status: statuses?.[id] };
                  }}
                  captions={captions} setCaptions={setCaptions} t={t} /></Suspense>
              )}
              {page === "ps_uiLanguages" && enabled(ids.ui) && (
                <Suspense fallback={null}><ImportTranslations draft={draft} setDraft={setDraft} /></Suspense>
              )}
              {page === "ps_cache" && (
                <section>
                  <h3>
                    <HardDrive />
                    {t("ps_cache")}
                  </h3>
                  {select(
                    "proxy",
                    [0, 540, 720, 1080],
                    [t("ps_original"), "540p", "720p", "1080p"],
                  )}
                  {!!draft.proxy && <>
                    <label>{t("ps_proxyFormat")}
                      <select name="proxyFormat" value={playbackFormat(draft.proxyFormat, !!runtime.formats)}
                        onChange={event => patch({ proxyFormat: event.currentTarget.value as ProjectSettings["proxyFormat"] })}>
                        {proxyFormats.filter(id => runtime.formats || id === "h264").map(id =>
                          <option key={id} value={id}>{proxyLabels[id]}</option>)}
                      </select>
                    </label>
                    {select("cacheMode", ["auto", "manual", "off"], [t("cacheIdle"), t("cacheManual"), t("ps_off")])}
                    <p>{t("ps_cacheNote")}</p>
                  </>}
                  {library && CodecPanel && (
                    <p>{t("ps_cacheMB")} · {draft.cacheMB ? draft.cacheMB + " MiB" : t("ps_off")}<br />
                      {t("cacheLocation")}</p>
                  )}
                  {!library && CodecPanel &&
                    select(
                      "cacheMB",
                      [0, 64, 128, 256, 512, 1024],
                      [t("ps_off"), "64 MiB", "128 MiB", "256 MiB", "512 MiB", "1024 MiB"],
                    )}
                </section>
              )}
              {page === "ps_color" && ColorSettings && (
                <Suspense fallback={null}><ColorSettings sources={state.value?.videos} draft={draft} patch={patch} select={select} numeric={numeric}
                  uploading={uploading} setUploading={setUploading} report={message => { error.value = message; }} t={t} /></Suspense>
              )}
              {page === "ps_captureTab" && (
                <section>
                  <h3>
                    <Mic />
                    {t("ps_captureTab")}
                  </h3>
                  {select(
                    "capture",
                    ["auto", "opus", "pcm"],
                    [t("ps_auto"), "WebM · Opus", "WebM · PCM"],
                  )}
                  {draft.capture !== "pcm" && select("bitrate", [64, 96, 128, 192, 256, 320])}
                  {select(
                    "pcm",
                    ["pcm_s16le", "pcm_s24le", "pcm_f32le"],
                    ["WAV · PCM 16-bit", "WAV · PCM 24-bit", "WAV · Float 32-bit"],
                  )}
                  {select("aac", [96, 128, 192, 256, 320])}
                </section>
              )}
              {page === "ps_codecs" && CodecPanel && (
                <Suspense fallback={null}><CodecPanel
                  value={draft.codecs}
                  onChange={(codecs) => patch({ codecs })}
                  cacheMB={draft.cacheMB ?? 0}
                  onCache={(cacheMB) => patch({ cacheMB })}
                /></Suspense>
              )}
              {page === "ps_subtitles" && (
                <section>
                  <h3>
                    <Subtitles />
                    {t("ps_subtitles")}
                  </h3>
                  {numeric("minChars", 1, 120)}
                  {numeric("maxChars", 1, 120)}
                  {numeric("linesPerCue", 1, 6)}
                </section>
              )}
              {page === "ps_loudness" && (
                <section>
                  <h3>
                    <AudioLines />
                    {t("audio")}
                  </h3>
                  {select("sampleRate", [44100, 48000, 96000], ["44.1 kHz", "48 kHz", "96 kHz"])}
                  {select("channels", [1, 2], [t("ps_mono"), t("ps_stereo")])}
                  {select(
                    "standard",
                    standards,
                    standards.map((name) => (name === "Custom" ? t("ps_custom") : name)),
                  )}
                  <label data-tip={t("ps_audioNote")}>
                    {t("ps_target")}
                    <input
                      type="text"
                      name="target"
                      value={targetInput}
                      onInput={(e) => setTargetInput(e.currentTarget.value)}
                    />
                  </label>
                </section>
              )}
            </div>
          </div>
          {error.value && <p class="danger">{error.value}</p>}
          <footer class="row">
            <button
              type="button"
              onClick={() => {
                reset();
              }}
            >
              {t("ps_defaults")}
            </button>
            <div class="grow" />
            <button type="button" onClick={() => dialog.current?.close()}>
              {t("cancel")}
            </button>
            <button type="submit" class="primary" disabled={busy.value || uploading}>
              {t("save")}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  );
}
