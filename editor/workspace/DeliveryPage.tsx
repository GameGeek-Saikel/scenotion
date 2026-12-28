/** @jsxImportSource preact */
import { DockCard } from "./Dock";
import { cutFor } from "../../src/narration/languageCuts";
import { encoderLabel } from "../../src/narration/encoding";
import { availableDelivery, extendedImage } from "../../src/plugins/media";
import { VOICE_LANE } from "../../src/narration/lanes";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useApplication, useDuration, usePreviewSettings } from "@scenotion/ui";
import { Download, Film, Image as ImageIcon, ListVideo, Pencil, Rocket, Square, X } from "lucide-preact";
import type { CoverFocus } from "../../plugins/cover/src/cover/Export";
import { coverFormatName, coverOutput, coverResolutionName } from "../../src/narration/cover";
import {
  audioLabel,
  allDeliveryLanguages,
  deliveryTrack,
  outputPicture,
  orderedVideo,
  renderParts,
  type Delivery,
  type RenderJob,
} from "../../src/narration/delivery";
import { t } from "../i18n/messages";
import { runtime, availableLanguages as videoLanguages } from "../plugins/state";
import { BASE, readJson } from "../narration/api";
import { engine } from "../narration/audio";
import { deliveryPreview } from "../narration/playback";
import { current, emptyPicture, error, locale, state, projectDefaults } from "../narration/studio";
import { warnings } from "../narration/BilingualPane";
import { setVideoLocale } from "../i18n";
import { deliveryFolder, dl, initialDelivery, Settings } from "./DeliverySettings";
import { DeliveryViewer } from "./DeliveryViewer";
import { useSequence } from "./sequence";
import { DeliveryGrid, DeliveryHeader, DeliveryLayout, useDeliveryLayout } from "./DeliveryLayout";
import "./delivery.css";

function useQueue(project: string) {
  const url = BASE + "/queue?project=" + encodeURIComponent(project);
  const key = "scenotion.render." + project;
  const [jobs, setJobs] = useState<RenderJob[]>([]);
  const [selected, select] = useState("");
  const [pending, setPending] = useState(false);
  const [offline, setOffline] = useState(false);
  const generation = useRef(0);
  const active = jobs.find((j) => j.status === "running");
  const focused = jobs.find((j) => j.id === selected) ?? jobs[0];
  async function refresh() {
    const id = ++generation.current;
    try {
      const list = await readJson<RenderJob[]>(
        await fetch(url, { signal: AbortSignal.timeout(10000) }),
      );
      if (id !== generation.current) return;
      const previous = sessionStorage.getItem(key);
      if (previous && !list.some((j) => j.id === previous)) error.value = dl("interrupted");
      const live = list.find((j) => j.status === "running");
      if (live) sessionStorage.setItem(key, live.id);
      else sessionStorage.removeItem(key);
      setOffline(false);
      setJobs(list);
    } catch {
      if (id === generation.current) setOffline(true);
    }
  }
  useEffect(() => {
    let stopped = false;
    let timer: number;
    async function poll() {
      await refresh();
      if (!stopped) timer = window.setTimeout(poll, active ? 220 : 1400);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
      generation.current++;
    };
  }, [project, !!active]);
  async function submit(action: string, id?: string, options?: Delivery, attempt?: string) {
    setPending(true);
    error.value = "";
    try {
      const job = await readJson<RenderJob>(
        await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, id, options, attempt, revision: state.value!.revision }),
        }),
      );
      if (action !== "remove") select(job.id);
      await refresh();
      return true;
    } catch (e) {
      error.value = action === "cancel" ? dl("cancelFailed") : e instanceof Error ? e.message : String(e);
    } finally {
      setPending(false);
    }
  }
  return { jobs, active, focused, select, submit, pending, offline };
}

function reason(message: string) {
  if (message.startsWith("Project changed")) return dl("stale");
  if (message.startsWith("No new frame")) return dl("stall");
  if (message.startsWith("No audible")) return dl("noAudio");
  if (message.startsWith("No output.")) return dl("noOutput");
  if (message.startsWith("Render browser crashed")) return dl("crash") + " " + message;
  if (message.startsWith("FFmpeg timed out")) return dl("timeout") + " " + message;
  return message;
}

function Queue({
  jobs,
  active,
  focused,
  select,
  submit,
  pending,
  offline,
  edit,
  editing,
}: ReturnType<typeof useQueue> & { edit: (job: RenderJob) => void; editing?: string }) {
  const busy = pending || !!active || offline || !!editing;
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = active ? '[data-status="running"]' : '[aria-current="true"]';
    list.current?.querySelector(target)?.scrollIntoView({ block: "nearest" });
  }, [active?.id, focused?.id]);
  return (
    <DockCard name="queue" as="aside" class="card dl-queue">
      <DeliveryHeader name="queue">
        <h2>
          <ListVideo />
          {dl("queue")}
        </h2>
        <small>{jobs.length}</small>
      </DeliveryHeader>
      {offline && (
        <p class="danger" role="alert">
          {dl("offline")}
        </p>
      )}
      <div class="dl-scroll" ref={list}>
        {!jobs.length && (
          <div class="dl-empty">
            <Film />
            <strong>{dl("empty")}</strong>
          </div>
        )}
        {jobs.map((job, i) => {
          const o = job.options!;
          const live = job.status === "running";
          const stopping = job.cancelRequested === true;
          const coverOnly = o.covers && !o.video && !o.audio && !(o.captions && o.sidecar !== "off");
          const cover = o.covers && o.language !== allDeliveryLanguages &&
            coverOutput(state.value!.script, o.language, o.coverOptions);
          const coverTitle = cover
            ? coverFormatName(extendedImage(cover.format) && !runtime.formats ? "png" : cover.format) +
              " · " + coverResolutionName[cover.resolution]
            : t("cvCover");
          const title = o.video
            ? o.container.toUpperCase() + " · " + encoderLabel(o.encoder, o.codec)
            : o.audio
              ? audioLabel[o.audioCodec]
              : coverOnly ? coverTitle : o.sidecar.toUpperCase();
          const percent = Math.floor(100 * job.progress);
          return (
            <article
              key={job.id}
              class="dl-job"
              data-status={job.status}
              aria-current={job === focused}
            >
              <div class="row">
                <button class="dl-select" onClick={() => select(job.id)} title={o.name}>
                  {dl("job")} {i + 1}
                  <b>
                    {editing === job.id ? dl("editing") : dl(stopping ? "stopping" : live ? job.stage : job.status)}
                    {live && " · " + percent + "%"}
                    {!!job.recoveries && " · " + dl("recoveries") + " " + job.recoveries}
                    {job.status === "done" &&
                      job.elapsed != null &&
                      " · " + (job.elapsed / 1000).toFixed(1) + " s"}
                  </b>
                </button>
                {(live || job.status === "waiting") && job.stage !== "publish" && (
                  <button
                    class="icon dl-cancel"
                    title={dl("cancelRender")}
                    aria-label={dl("cancelRender") + " · " + o.name}
                    disabled={pending || offline || stopping}
                    onClick={() => {
                      if (confirm(dl("confirmCancel") + "\n" + o.name))
                        void submit("cancel", job.id, undefined, job.attempt);
                    }}
                  >
                    <Square />
                  </button>
                )}
                {!live && job.status !== "waiting" && (
                  <>
                    <button
                      class="icon dl-edit"
                      title={dl("edit")}
                      onClick={() => edit(job)}
                      disabled={pending || !!editing || !!active}
                    >
                      <Pencil />
                    </button>
                    <button
                      title={dl("remove")}
                      class="icon"
                      onClick={() => submit("remove", job.id)}
                      disabled={pending || editing === job.id}
                    >
                      <X />
                    </button>
                  </>
                )}
              </div>
              <button class="dl-info" onClick={() => select(job.id)}>
                {coverOnly ? <ImageIcon /> : <Film />}
                <strong title={o.name}>{o.name}</strong>
                <small class="dl-format">
                  {title}
                  {o.video && " · " + o.fps + " fps"}
                  <span>
                    {o.language === allDeliveryLanguages ? dl("allLanguages") : o.language}
                    {" · "}
                    {coverOnly ? t("cvCoverOnly") : dl(o.individual ? "multiple" : "single")}
                    {o.covers && !coverOnly && " · " + t("cvCover") + (cover ? " " + coverTitle : "")}
                  </span>
                </small>
                <small class="dl-path" data-tip={deliveryFolder(o)}>{deliveryFolder(o)}</small>
              </button>
              {live && <progress max="1" value={job.progress} />}
              {live && job.stage === "frames" && !!job.renderStats?.fps &&
                <small class="dl-metrics">
                  {dl("throughput")} {job.renderStats.fps.toFixed(2)} fps
                  {job.renderStats.secondsLeft !== undefined &&
                    <span>{dl("frameETA")} {remainingTime(job.renderStats.secondsLeft)}</span>}
                </small>}
              {job.error && (
                <p class="danger" role="alert">
                  {dl(job.stage)} · {reason(job.error)}
                </p>
              )}
              {job.files.map((file, index) => (
                <a title={file} href={BASE + "/result?id=" + job.id + "&index=" + index} download>
                  <Download />
                  <span>{file.split("/").pop()}</span>
                </a>
              ))}
              {runtime.cover && job.status === "done" && job.files.length > 1 &&
                <runtime.cover.Delivery mode="download" job={job} />}
              {!!job.warnings.length && (
                <details>
                  <summary>
                    {t("exportWarnings")} · {job.warnings.length}
                  </summary>
                  {job.warnings.map((w) => (
                    <p>
                      {w
                        .split(" ")
                        .map((code) => warnings[code] ?? code)
                        .join(" ")}
                    </p>
                  ))}
                </details>
              )}
            </article>
          );
        })}
      </div>
      <footer>
        <button
          class="dl-run"
          disabled={busy || !focused || !["queued", "error", "cancelled"].includes(focused.status)}
          onClick={() => submit("run", focused.id)}
        >
          {dl("run")}
        </button>
        <button
          class="primary dl-run-all"
          disabled={busy || !jobs.some((j) => j.status === "queued")}
          onClick={() => submit("all")}
        >
          <Rocket />
          {dl("all")}
        </button>
      </footer>
    </DockCard>
  );
}

export function DeliveryPage({ back, layout, initialRange, fromCover = false }: {
  back: () => void;
  fromCover?: boolean;
  layout: ReturnType<typeof useDeliveryLayout>;
  initialRange?: Delivery["range"];
}) {
  const { player } = useApplication();
  const data = state.value!;
  const track = current()!;
  const empty = emptyPicture();
  const [tab, setTab] = useState((fromCover || empty) && runtime.cover ? "cvCover" : "video");
  const [focus, setFocus] = useState<CoverFocus>({});
  const [draft, setOptions] = useState(() => {
    let saved = data.delivery
      ? availableDelivery(data.delivery, !!runtime.hardware, !!runtime.formats)
      : initialDelivery();
    if (runtime.cover && empty)
      return { ...saved, video: false, audio: false, captions: false, embed: false, individual: false,
        language: locale.value, covers: true };
    // A cover-only draft can outlive an empty timeline or the cover plugin.
    if (saved.covers && !saved.video && !saved.audio && !saved.captions &&
        (!fromCover || saved.preset === "master" || !coverOutput(data.script, locale.value, saved.coverOptions))) {
      saved = { ...initialDelivery(), name: saved.name, folder: saved.folder, coverOptions: saved.coverOptions };
    }
    if (fromCover) return { ...saved, language: locale.value };
    // Only the explicit range command carries edit-page marks into a delivery draft.
    if (initialRange) return { ...saved, language: locale.value, individual: false, range: initialRange };
    const languages = videoLanguages(data.script.settings);
    return (saved.language === allDeliveryLanguages && runtime.providers.video) || languages.includes(saved.language)
      ? saved
      : { ...saved, language: locale.value };
  });
  // A saved VO solo must not silence all other tracks after narration is closed.
  const options = useMemo(() => {
    if (draft.solo !== VOICE_LANE || draft.language === allDeliveryLanguages ||
        data.tracks[draft.language]?.narration) return draft;
    return { ...draft, solo: undefined };
  }, [draft, data]);
  const pendingSave = useRef<(() => void) | undefined>(undefined);
  const first = useRef(options);
  useLayoutEffect(() => {
    if (!data.library || first.current === options) return;
    const save = () => {
      if (pendingSave.current !== save) return;
      pendingSave.current = undefined;
      const body = JSON.stringify({ action: "delivery", id: data.script.project, options });
      data.delivery = options;
      void fetch(BASE + "/library", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: new Blob([body]).size < 60000,
      }).then(readJson).catch(e => { error.value = String(e); });
    };
    pendingSave.current = save;
    const timer = setTimeout(save, 350);
    return () => clearTimeout(timer);
  }, [options]);
  useLayoutEffect(() => {
    const flush = () => pendingSave.current?.();
    window.addEventListener("pagehide", flush);
    if (options.language !== allDeliveryLanguages && options.language !== locale.peek())
      setVideoLocale(options.language);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  const queue = useQueue(data.script.project);
  const [editing, setEditing] = useState<{ id: string; draft: Delivery }>();
  const { items } = useSequence(0);
  const { fps } = usePreviewSettings();
  const duration = useDuration();
  const preview = useMemo(
    () => deliveryTrack(track, options, cutFor(data.script, track.locale).originals),
    [track, options.hidden, options.muted, options.captions, options.solo],
  );
  const change = (patch: Partial<Delivery>) => {
    if (patch.language && patch.language !== allDeliveryLanguages && patch.language !== locale.value) {
      setVideoLocale(patch.language);
      const next = data.tracks[patch.language];
      patch = {
        ...patch,
        captions: patch.captions ?? (draft.covers && !draft.video && !draft.audio && !draft.captions
          ? false : next.captions && next.captionTrackVisible),
        range: patch.range,
      };
    }
    setOptions((prev) => ({ ...prev, ...patch }));
  };
  useLayoutEffect(() => {
    deliveryPreview.value = {
      track: {
        ...preview,
        ...outputPicture(preview, options, projectDefaults),
        captionTrackVisible: options.captions && options.burn,
      },
      hideScene: options.hidden.includes(0),
    };
    engine.update(preview);
    player.requestRender();
    return () => {
      deliveryPreview.value = null;
      engine.update(current()!);
      player.requestRender();
    };
  }, [preview, player, options.burn, options.filter, options.retime, options.subtitleOffset]);
  useEffect(() => {
    const initialLanguage = locale.peek();
    const solo = engine.solo.peek();
    if (solo >= 0) engine.toggleSolo(solo);
    return () => {
      player.togglePlayback(false);
      if (locale.peek() !== initialLanguage) setVideoLocale(initialLanguage);
      if (solo >= 0) engine.toggleSolo(solo);
    };
  }, []);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !e.isComposing &&
        !document.fullscreenElement &&
        !document.querySelector("dialog[open], .dropdown:popover-open, :is(select:open)")
      ) {
        if (layout.full) layout.maximize(null);
        else back();
      }
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [back, layout.full, layout.maximize]);
  useEffect(() => {
    if (queue.active || tab === "cvCover") player.togglePlayback(false);
  }, [queue.active?.id, tab]);
  const live = queue.active;
  const display = (live?.locale && data.tracks[live.locale]) || track;
  const clips = display.video ? orderedVideo(display) : items;
  const active = live?.options ?? options;
  const previewCover = tab === "cvCover" && !!runtime.cover && !live?.options?.video;
  const seconds = (tr: typeof track) =>
    tr.video ? Math.max(tr.pictureEnd, tr.audioEnd) : duration / fps;
  const scenes = track.video && !data.resolvedBase ? [] : items.map(({ start, end }) => ({ start, end }));
  const parts = renderParts(track, { ...options, scenes });
  function load(o: Delivery) {
    if (o.language !== allDeliveryLanguages && locale.peek() !== o.language) setVideoLocale(o.language);
    setOptions(availableDelivery(o, !!runtime.hardware, !!runtime.formats));
  }
  function cancel() {
    if (editing) load(editing.draft);
    setEditing(undefined);
  }
  function edit(job: RenderJob) {
    queue.select(job.id);
    layout.show("settings", true);
    setEditing({ id: job.id, draft: options });
    if (runtime.cover && job.options?.covers && !job.options.video && !job.options.audio) setTab("cvCover");
    load(job.options!);
  }
  async function add(update = false) {
    const targets = options.language === allDeliveryLanguages ? videoLanguages(data.script.settings) : [options.language];
    const covers = !!runtime.cover && (options.covers ?? options.video) &&
      targets.some(tag => !!coverOutput(data.script, tag, options.coverOptions));
    if (
      await queue.submit(update ? "update" : "add", update ? editing?.id : undefined, {
        ...options,
        covers,
        outputFilter: undefined,
        scenes,
      })
    )
      setEditing(undefined);
  }
  return (
    <DeliveryLayout.Provider value={layout}>
      <DeliveryGrid>
        <Settings
          options={options}
          tab={tab} setTab={setTab} focus={focus} setFocus={setFocus}
          change={change}
          pending={queue.pending}
          rendering={!!queue.active}
          editing={editing?.id}
          cancel={cancel}
          seconds={parts.reduce((sum, p) => sum + (p.end ?? seconds(track)) - p.start, 0)}
          add={add}
          failure={(msg) => {
            error.value = msg;
          }}
          hasSource={parts.length > 0}
        />
        {previewCover && runtime.cover && (
          <DockCard name="preview" class="card dl-monitor dl-cover-monitor">
            <DeliveryHeader name="preview"><h2><ImageIcon />{t("cvPreview")}</h2></DeliveryHeader>
            <runtime.cover.Delivery mode="preview" options={active} focus={focus} />
          </DockCard>
        )}
        <DeliveryViewer
          coverPreview={previewCover}
          track={display}
          clips={clips}
          options={active}
          change={change}
          live={live}
          duration={seconds(display)}
        />
        <Queue {...queue} edit={edit} editing={editing?.id} />
      </DeliveryGrid>
    </DeliveryLayout.Provider>
  );
}

function remainingTime(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, "0")).join(":");
}
