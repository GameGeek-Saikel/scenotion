/** @jsxImportSource preact */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useApplication, usePreviewSettings } from "@scenotion/ui";
import { AudioLines, Clipboard, LocateFixed } from "lucide-preact";
import { toFrame } from "../../src/narration/frames";
import { projectPreflight } from "../../src/narration/preflight";
import { locale, state } from "../narration/studio";
import { warnings } from "../narration/BilingualPane";
import { t } from "../i18n/messages";
import { BASE, readJson } from "../narration/api";
import { runtime } from "../plugins/state";
import type { measureMixes } from "../../server/mixLevels";

type Levels = Awaited<ReturnType<typeof measureMixes>>;

type Cut = ReturnType<typeof projectPreflight>["cuts"][number];

function issues(cut: Cut) {
  return [
    ...cut.firstWarnings.map(item => ({
      start: item.start, id: item.id, issue: item.warnings.map(w => warnings[w] ?? w).join(" · "),
    })),
    ...cut.shotOffsets.first.map(item => ({ ...item, issue:
      t("checkShot") + " " + (item.deltaFrames > 0 ? "+" : "") + item.deltaFrames + " " + t("checkFrames") })),
    ...cut.transitionLimits.first.map(item => ({ ...item, issue: [
      item.actualFrames < item.requestedFrames && t("checkTransition") + " " +
        item.requestedFrames + " → " + item.actualFrames + " " + t("checkFrames"),
      item.separateFades && t("fxSeparate"),
    ].filter(Boolean).join(" · ") })),
    ...cut.numberMismatches.first.map(item => ({ ...item, issue:
      t("checkNumbers") + " · " + item.source.join(", ") + " → " + item.target.join(", ") })),
    ...cut.overlappingCaptions.first.map(item => ({ ...item, issue: t("checkOverlap") })),
    ...cut.voiceOverruns.first.map(item => ({ ...item, issue:
      t("checkOverrun") + " · +" + item.extraFrames + " " + t("checkFrames") })),
    ...cut.shortCaptions.first.map(item => ({ ...item, issue: t("checkShort") })),
  ].sort((a, b) => a.start - b.start);
}

function count(cut: Cut) {
  return cut.shotOffsets.count + cut.numberMismatches.count + cut.transitionLimits.count +
    cut.voiceOverruns.count + cut.lineWarnings + cut.overlappingCaptions.count + cut.shortCaptions.count +
    Number(!!cut.audioTailFrames) + Number(!!cut.sourceDeltaFrames) + Number(!!cut.storyboardDeltaFrames);
}

type Mix = Levels["languages"][number];

function MixCurve({ mix, seconds, disabled, seek }: {
  mix: Mix;
  seconds: number;
  disabled: boolean;
  seek: (start: number) => void;
}) {
  const [time, setTime] = useState(0);
  if (!mix.history || seconds <= 0) return null;
  const { maxLUFS, step } = mix.history;
  const value = maxLUFS[Math.floor(time / step)];
  const label = time.toFixed(1) + " s" + (value != null ? " · " + value.toFixed(1) + " LUFS" : "");
  const width = 100 * step / seconds;
  return <div class="dl-mix-curve">
    <small>{t("checkMixCurve")} · {step} s</small>
    <div class="dl-mix-graph">
      <svg viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
        {maxLUFS.map((db, i) => {
          const height = db === null ? 0 : Math.min(32, Math.max(1, (db + 48) * 2 / 3));
          return <rect x={i * width} y={32 - height} width={width * .87} height={height} />;
        })}
        <rect class="cursor" x={time * 100 / seconds} y={0} width={.9} height={32} />
      </svg>
      <input type="range" min={0} max={Math.max(0, seconds - .1)} step={.1}
        disabled={disabled} aria-label={t("checkMixCurve") + " · " + mix.locale}
        aria-valuetext={label} value={time} onInput={e => {
          const next = e.currentTarget.valueAsNumber;
          setTime(next);
          seek(next);
        }} />
      <output>{label}</output>
    </div>
    <div class="dl-mix-points">
      {([["checkMixPeak", mix.peakAt], ["checkMixLoudest", mix.loudestAt]] as const).map(([key, start]) =>
        start !== null && start < seconds && <button type="button" disabled={disabled} data-point={key}
          onClick={() => { setTime(start); seek(start); }}>
          {t(key)} · {start.toFixed(1)} s
        </button>)}
    </div>
  </div>;
}

export function DeliveryChecks({ fps, busy }: { fps: number; busy: boolean }) {
  const data = state.value!;
  const { fps: previewFps } = usePreviewSettings();
  const { player } = useApplication();
  const [copied, setCopied] = useState("");
  const [manual, setManual] = useState(false);
  const report = useMemo(() => projectPreflight(data, fps), [data, fps]);
  const [measured, setMeasured] = useState<Levels>();
  const [measuring, setMeasuring] = useState(false);
  const [failure, setFailure] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  const levels = measured?.revision === data.revision ? measured : undefined;
  useEffect(() => {
    setFailure(false);
    setMeasuring(false);
    return () => request.current?.abort();
  }, [data.revision]);
  async function measure() {
    const { revision } = data;
    const controller = request.current = new AbortController();
    setFailure(false);
    setMeasuring(true);
    try {
      const query = new URLSearchParams({ project: data.script.project });
      const next = await readJson<Levels>(await fetch(BASE + "/mix-levels?" + query, {
        method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision }),
      }));
      if (next.revision !== revision || state.peek()?.revision !== revision) return;
      setMeasured(next);
      setCopied("");
    } catch {
      if (!controller.signal.aborted) setFailure(true);
    } finally {
      if (!controller.signal.aborted) setMeasuring(false);
    }
  }
  const total = report.offline.length + report.missing.length +
    report.cuts.reduce((n, cut) => n + count(cut), 0);
  const snapshot = () => JSON.stringify({ project: data.script.project, revision: data.revision,
    section: "preflight", ...report, levels: levels && {
      ...levels, languages: levels.languages.map(({ history, ...row }) => row),
    } }, null, 2);

  async function copy() {
    try {
      await navigator.clipboard.writeText(snapshot());
      setManual(false);
      setCopied(data.revision + "/" + fps);
    } catch {
      setCopied("");
      setManual(true);
    }
  }

  function seek(start: number) {
    player.togglePlayback(false);
    player.requestSeek(Math.max(0, toFrame(start, previewFps)));
  }

  return <details class="dl-checks">
    <summary>{t("checkProject")} · {total ? t("checkReview") + " " + total : t("checkClear")}</summary>
    <small>{t("checkScope")}</small>
    {report.offline.length > 0 && <p>{t("lib_offline")} · {report.offline.join(", ")}</p>}
    {report.missing.length > 0 && <p>{t("pluginMissing")} · {report.missing.join(", ")}</p>}
    {runtime.providers.audio && <div class="dl-measure">
      <button type="button" disabled={measuring || busy || !!report.offline.length} onClick={measure}>
        <AudioLines /> {t(measuring ? "checkMeasuring" : "checkMeasure")}
      </button>
      <small>{t("checkMixScope")}</small>
      {failure && <p role="alert" class="danger">{t("checkMixFailed")}</p>}
      {levels && <small role="status">{t("checkMixTarget")} {levels.targetLUFS} LUFS
        {levels.spreadLU !== null && " · " + t("checkMixGap") + " " + levels.spreadLU.toFixed(1) + " LU"}
      </small>}
    </div>}
    {report.cuts.map(cut => {
      const selected = cut.locale === locale.value;
      const markers = issues(cut);
      const mix = levels?.languages.find(row => row.locale === cut.locale);
      return <section key={cut.locale} data-check-language={cut.locale}>
        <strong>{cut.locale} · {cut.seconds.toFixed(2)} s · {cut.captionCount} {t("checkCaptions")}</strong>
        {cut.readingPace.fastest.length > 0 && <details class="dl-pace">
          <summary>{t("checkPace")} · {cut.readingPace.average} {t("checkCps")}</summary>
          <small>{t("checkFastest")}{!selected && " · " + t("checkSwitch")}</small>
          {cut.readingPace.fastest.map(cue => <button type="button" class="dl-check-link"
            disabled={!selected || busy} title={cue.id} onClick={() => seek(cue.start)}>
            <LocateFixed /> {cue.start.toFixed(2)} s · {cue.perSecond.toFixed(1)} {t("checkCps")}
          </button>)}
        </details>}
        {mix && <div data-mix-level={cut.locale}>
          {mix.integratedLUFS !== null ? mix.integratedLUFS.toFixed(1) + " LUFS" : t("checkMixEmpty")}
          {mix.deltaLU !== null && " (" + (mix.deltaLU > 0 ? "+" : "") + mix.deltaLU.toFixed(1) + " LU)"}
          {mix.truePeakDb !== null && " · " + mix.truePeakDb.toFixed(1) + " dBTP"}
          {mix.loudnessRangeLU !== null && " · LRA " + mix.loudnessRangeLU.toFixed(1) + " LU"}
          <MixCurve key={data.revision} mix={mix} seconds={cut.seconds} disabled={!selected || busy} seek={seek} />
        </div>}
        {[
          [t("checkSource"), cut.sourceDeltaFrames],
          [t("checkBoard"), cut.storyboardDeltaFrames],
          [t("checkTail"), cut.audioTailFrames],
        ].map(([name, frames]) => !!frames && <div>{name} · {Number(frames) > 0 ? "+" : ""}{frames} {t("checkFrames")}</div>)}
        {(markers.length > 0 || mix?.history) && !selected && <small>{t("checkSwitch")}</small>}
        {markers.map(({ start, issue, id }) => <button type="button" class="dl-check-link"
          disabled={!selected || busy} title={id} onClick={() => seek(start)}>
          <LocateFixed /> {start.toFixed(2)} s · {issue}
        </button>)}
        {(cut.lineWarnings > 8 || cut.overlappingCaptions.count > 8 || cut.shortCaptions.count > 8 ||
          cut.shotOffsets.count > 8 || cut.numberMismatches.count > 8 || cut.transitionLimits.count > 8 || cut.voiceOverruns.count > 8) &&
          <small>{t("checkLimit")}</small>}
      </section>;
    })}
    <button type="button" onClick={copy}><Clipboard />{t("checkCopy")}</button>
    <small role="status">{manual ? t("checkManual") :
      copied === data.revision + "/" + fps ? t("checkCopied") : ""}</small>
    {manual && <textarea readOnly aria-label={t("checkProject")} value={snapshot()} onFocus={e => e.currentTarget.select()} />}
  </details>;
}
