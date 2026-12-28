/** @jsxImportSource preact */
import { useApplication } from "@scenotion/ui";
import { basicFormats } from "../../src/plugins/media";
import { t } from "../i18n/messages";
import { useEffect, useRef, useState } from "preact/hooks";
import { Mic, Pause, Play, Upload, Volume2, VolumeX } from "lucide-preact";
import { time } from "../workspace/shared";
import { setCaption } from "../../src/narration/links";
import { runtime, availableLanguages as videoLanguages } from "../plugins/state";
import { captionSource, languageName, setCaptionText } from "../../src/narration/model";
import { sourceTime, type Studio } from "../../src/narration/timeline";
import type { VoiceTake } from "../../src/narration/model";

import { audioUrl, removeTake } from "./api";
import { useInspectorAutosave } from "./inspectorAutosave";
import { peer } from "./compare";
import { monitoring } from "./audio";
import { Waveform } from "./Waveform";
import { TranscriptReview } from "./TranscriptReview";
import {
  action,
  busy,
  current,
  device,
  selectDevice,
  voiceArmed,
  arming,
  allowMicrophone,
  autoSpeech,
  inputName,
  edit,
  editTake,
  importMedia,
  locale,
  phase,
  progress,
  preroll,
  recovery,
  recover,
  refresh,
  readStudio,
  revert,
  selected,
  state,
  target,
} from "./studio";

const round = (v: number) => Number(v.toFixed(3));
const working = () => busy.value || phase.value !== "idle";
const locked = working;
export const warnings: Record<string, string> = {
  "missing-text": t("missingText"),
  "missing-voice": t("missingVoice"),
  overlap: t("outOfBounds"),
  "stale-voice": t("staleVoice"),
  overrun: t("overrun"),
  "audio-tail": t("audioTail"),
  "audio-only": t("audioOnly"),
  "no-output": t("dl_noOutput"),
};

function TakeMonitor({ take }: { take: VoiceTake }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(100);
  const url = audioUrl({ project: state.value!.script.project, locale: take.locale,
    lineId: take.lineId, takeId: take.id });
  // Follow the media clock between the browser's infrequent timeupdate events.
  useEffect(() => {
    if (!playing) return;
    const audio = ref.current!;
    let frame: number;
    const tick = () => {
      setPosition(audio.currentTime);
      if (!audio.paused) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  const pause = t(playing ? "pause" : "monitorTake");
  const mute = t(muted ? "audioOn" : "audioOff");
  return <>
    <audio ref={ref} preload="metadata" src={url} muted={muted}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onTimeUpdate={e => { if (e.currentTarget.paused) setPosition(e.currentTarget.currentTime); }} />
    <div class="take-monitor">
      <button class="icon" type="button" title={pause} aria-label={pause} onClick={() => {
        const audio = ref.current!;
        if (audio.paused) void audio.play().catch(() => { progress.value = t("missingVoice"); });
        else audio.pause();
      }}>{playing ? <Pause /> : <Play />}</button>
      <Waveform url={url} position={position} duration={take.duration}
        seek={seconds => { ref.current!.currentTime = seconds; setPosition(seconds); }} />
      <button class="icon" type="button" title={mute} aria-label={mute} onClick={() => setMuted(!muted)}>
        {muted ? <VolumeX /> : <Volume2 />}
      </button>
      <div class="take-level">
        <span>{time(position, 1)} / {time(take.duration, 1)}</span>
        <input type="range" min={0} max={100} value={volume} aria-label={t("monitorVolume")}
          style={{ "--level": volume + "%" }} onInput={e => {
            setVolume(e.currentTarget.valueAsNumber);
            ref.current!.volume = e.currentTarget.valueAsNumber / 100;
            setMuted(false);
          }} />
      </div>
    </div>
  </>;
}

function TakeEditor({ take }: { take: VoiceTake }) {
  const options = {
    project: state.value!.script.project,
    locale: take.locale,
    lineId: take.lineId,
    takeId: take.id,
  };
  const fields = {
    offset: t("offset"),
    trimStart: t("trimStart"),
    trimEnd: t("trimEnd"),
    gainDb: t("gain"),
    fadeIn: t("fadeIn"),
    fadeOut: t("fadeOut"),
  };
  const autosave = useInspectorAutosave(async (changes) => {
    const patch = Object.fromEntries(
      Object.entries(changes).map(([key, value]) => [key, Number(value)]),
    );
    await editTake({ ...options, patch }, await readStudio());
  });
  return (
    <div class="narration-editor">
      <form
        data-autosave
        onInput={autosave.onInput}
        onFocusOut={autosave.onFocusOut}
        onSubmit={autosave.onSubmit}
      >
        <div class="narration-fields">
          {Object.entries(fields).map(([key, name]) => (
            <label class="narration-field" key={key}>
              {name}
              <input
                type="number"
                name={key}
                step="any"
                required
                value={autosave.value(key, round(take[key as keyof typeof fields]))}
              />
            </label>
          ))}
        </div>
        <div class="narration-actions">
          <button
            type="button"
            class="danger"
            disabled={locked()}
            onClick={() => {
              if (confirm(t("deleteTakePrompt")))
                void action(async () => {
                  await removeTake(options);
                  await refresh();
                });
            }}
          >
            {t("deleteTake")}
          </button>
        </div>
      </form>
    </div>
  );
}

export function LineEditor({ data }: { data: Studio }) {
  const clip = target()!;
  const lang = locale.value;
  const languages = videoLanguages(data.script.settings);
  const line = data.script.lines.find((item) => item.id === clip.id)!;
  const other = peer.value;
  const fields = useInspectorAutosave(async (changes, scope) => {
    const latest = await readStudio();
    const track = latest.tracks[lang];
    const timing = track?.clips.find((item) => item.id === line.id);
    if (!timing) throw Error(t("conflict"));
    await edit((script) => {
      const item = script.lines.find((entry) => entry.id === line.id);
      if (!item) throw Error(t("conflict"));
      for (const key of languages) {
        if (changes[key] !== undefined) setCaptionText(item, key, changes[key].trim(), captionSource(script));
      }
      if (changes.scene !== undefined) item.scene = changes.scene.trim();
      if (changes.workflow === "script" || changes.workflow === "voice" || changes.workflow === "picture")
        item.workflow = changes.workflow;
      else if (changes.workflow === "") delete item.workflow;
      if (changes.start !== undefined || changes.duration !== undefined) {
        const start = Number(changes.start ?? timing.captionStart);
        const duration = Number(changes.duration ?? timing.captionEnd - timing.captionStart);
        const moved = changes.start !== undefined && start !== round(timing.captionStart);
        const resized =
          changes.duration !== undefined && duration !== round(timing.captionEnd - timing.captionStart);
        if (moved || resized) setCaption(script, track, timing, start, duration);
      }
    }, latest, [], scope);
    progress.value = t("savedScript");
  });
  return (
    <form
      class="vo-form"
      data-autosave
      onInput={fields.onInput}
      onFocusOut={fields.onFocusOut}
      onSubmit={fields.onSubmit}
    >
      {[lang, ...(other ? [other] : []), ...languages.filter(key => key !== lang && key !== other)].map((key) => (
        <label class={"vo-script " + key} key={key}>
          <span>
            {languageName(key)} ·{" "}
            {round(
              data.tracks[key].clips.find((c) => c.id === line.id)!.captionEnd -
                data.tracks[key].clips.find((c) => c.id === line.id)!.captionStart,
            )}
            s
          </span>
          <textarea
            autoFocus={key === lang && !line.text[key]}
            name={key}
            rows={3}
            maxLength={50000}
            placeholder={t("scriptHint")}
            value={fields.value(key, line.text[key])}
          />
        </label>
      ))}
      <div class="narration-fields">
        <label>
          {t("scene")}
          <input
            name="scene"
            required
            maxLength={120}
            pattern=".*\S.*"
            value={fields.value("scene", line.scene)}
          />
        </label>
        <label data-tip={t(clip.workflow === "picture" ? "picturePlan" : clip.workflow === "voice" ? "voicePlan" : "scriptPlan")}>
          {t("lineWorkflow")}
          <select name="workflow" value={fields.value("workflow", line.workflow)}>
            <option value="">{t("inherit")}</option>
            <option value="script">{t("scriptFirst")}</option>
            <option value="voice">{t("voiceFirst")}</option>
            <option value="picture">{t("pictureFirst")}</option>
          </select>
        </label>
        <label>
          {t("cueStart")}
          <input
            type="number"
            step="any"
            required
            name="start"
            min="0"
            max="86400"
            value={fields.value("start", round(clip.captionStart))}
          />
        </label>
        <label>
          {t("captionDuration")} {clip.link && " · " + t("linked")}
          <input
            type="number"
            step="any"
            required
            min="0.01"
            max="86400"
            name="duration"
            readOnly={!!clip.link}
            value={fields.value("duration", round(clip.captionEnd - clip.captionStart))}
          />
        </label>
      </div>
      <div class="narration-actions">
        <button type="button" disabled={working()} onClick={() => void action(revert)}>
          {t("undo")}
        </button>
        <button
          type="button"
          disabled={locked()}
          onClick={() => {
            if (confirm(t("removePrompt")))
              void action(() =>
                edit((s) => {
                  s.lines = s.lines.filter((l) => l.id !== line.id);
                }),
              );
          }}
        >
          {t("remove")}
        </button>
      </div>
    </form>
  );
}

export function NarrationPane({ tab, voiceOnly = false }: { tab: string; voiceOnly?: boolean }) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const data = state.value;
  const clip = target();
  const lang = locale.value;
  const track = current();

  const scan = async () => {
    const devices = await navigator.mediaDevices?.enumerateDevices();
    const inputs = devices?.filter((d) => d.kind === "audioinput" && d.deviceId) ?? [];
    setDevices(inputs);
  };
  useEffect(() => {
    const rescan = () => void scan().catch(() => {});
    rescan();
    navigator.mediaDevices?.addEventListener("devicechange", rescan);
    return () => navigator.mediaDevices?.removeEventListener("devicechange", rescan);
  }, [phase.value]);
  return (
    <div id={tab}>
      <div class="narration-root">
        {data && track && (
          <>
            {clip?.take && <TakeMonitor key={clip.take.locale + "/" + clip.take.id} take={clip.take} />}
            <div class="narration-actions">
              <select
                class="vo-input"
                aria-label={t("mic")}
                disabled={locked()}
                value={device.value}
                onChange={(e) => {
                  selectDevice(e.currentTarget.value);
                }}
              >
                <option value="">{t("defaultMic")}</option>
                {device.value && !devices.some((d) => d.deviceId === device.value) && (
                  <option value={device.value}>
                    {devices.length ? t("micLost") : t("micAccess")}
                  </option>
                )}
                {devices
                  .filter((d) => d.deviceId)
                  .map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || "Mic " + (i + 1)}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                class="icon"
                disabled={locked()}
                title={t("micAccess")}
                aria-label={t("micAccess")}
                onClick={() =>
                  void action(async () => {
                    await allowMicrophone();
                    await scan();
                  })
                }
              >
                <Mic />
              </button>
            </div>
            {runtime.audio && <label class="monitor-switch">
              <input
                type="checkbox"
                checked={monitoring.value}
                disabled={locked() && phase.value !== "recording"}
                onChange={(e) => (monitoring.value = e.currentTarget.checked)}
              />
              {t("mx_monitor")}
            </label>}
            {(phase.value === "recording" || voiceArmed.value) && (
              <div class="recording-status">
                <small>
                  {t("narrationTrack")} ·{" "}
                  {arming.value ? t("micStarting") : inputName.value}
                </small>
              </div>
            )}
            <label>
              <input
                type="checkbox"
                disabled={locked()}
                checked={autoSpeech.value}
                onChange={() => (autoSpeech.value = !autoSpeech.value)}
              />
              {t("autoSpeech")}
            </label>
            <label>
              <input
                type="checkbox"
                disabled={locked() || voiceArmed.value}
                checked={!voiceArmed.value && preroll.value}
                onChange={() => (preroll.value = !preroll.value)}
              />
              {t("countdown")}
            </label>
            {recovery.value.map((part) => (
              <button
                key={part}
                disabled={locked()}
                onClick={() => void action(() => recover(part))}
              >
                {t("recover")} · {part.split(".").slice(0, 2).join(" ")}
              </button>
            ))}
            {clip && (
              <div class="vo-warning">{clip.warnings.map((w) => warnings[w]).join(" · ")}</div>
            )}
            {clip && (
              <>
                {!voiceOnly && <LineEditor key={clip.id + lang} data={data} />}
                <div class="narration-actions">
                  <label class="vo-file button">
                    <Upload />
                    {t("importRecording")}
                    <input
                      type="file"
                      accept={(runtime.formats ?? basicFormats).audioAccept}
                      disabled={locked()}
                      onChange={(e) => {
                        const file = e.currentTarget.files?.[0];
                        if (file) void action(() => importMedia(file));
                        e.currentTarget.value = "";
                      }}
                    />
                  </label>
                  <TranscriptReview key={lang + "/" + clip.id + "/" + clip.take?.id} disabled={locked() || !clip.take} />
                </div>
                {data.takes[lang][clip.id]?.takes.map((take, i) => (
                  <div class="narration-take" key={take.id}>
                    <button
                      class="narration-take-main"
                      disabled={locked() || clip.take?.id === take.id}
                      onClick={() =>
                        void action(async () => {
                          if (data.script.lines.find((line) => line.id === clip.id)?.removedTake?.[lang] === take.id) {
                            await edit((script) => {
                              const owner = script.lines.find((line) => line.id === clip.id)!;
                              if (owner.removedTake) delete owner.removedTake[lang];
                            });
                          }
                          if (take.active) return;
                          await editTake({
                            project: data.script.project,
                            locale: lang,
                            lineId: clip.id,
                            takeId: take.id,
                            patch: { active: true },
                          });
                        })
                      }
                    >
                      {clip.take?.id === take.id ? "● " : "○ "} {t("take")} {i + 1} · {round(take.duration)}s
                    </button>
                    {clip.take?.id !== take.id && (
                      <audio
                        controls
                        preload="none"
                        src={audioUrl({
                          project: data.script.project,
                          locale: lang,
                          lineId: clip.id,
                          takeId: take.id,
                        })}
                      />
                    )}
                  </div>
                ))}
                {clip.take && <TakeEditor key={clip.take.id} take={clip.take} />}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function useAddLine() {
  const { player } = useApplication();
  const add = () =>
    action(async () => {
      player.togglePlayback(false);
      const id = "line-" + Date.now().toString(36);
      const scene = player.playback.currentScene.name;
      await edit((script) => {
        const at = Math.max(0, sourceTime(current()?.warps ?? [], player.status.time));
        let start = at;
        for (const line of script.lines) {
          if (line.start - start >= 0.05) break;
          start = Math.max(start, line.end);
        }
        const next = script.lines.find((l) => l.start > start);
        const end = Math.min(start + 2, next?.start ?? Infinity);
        if (script.project === "footage" && !state.value?.footage) script.video ??= [];
        (script.captions ??= {})[locale.value] = true;
        script.lines.push({ id, scene, start, end, text: {} });
        script.lines.sort((a, b) => a.start - b.start);
      });
      selected.value = id;
    });
  return add;
}
