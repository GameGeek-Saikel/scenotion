/** @jsxImportSource preact */
import { defaultAacCoder, type Encoding } from "../../src/narration/delivery";
import { videoControls, type Capabilities, type VideoTuning } from "../../src/narration/encoding";
import { t } from "../i18n/messages";

export const dl = (key: string) => t("dl_" + key);
export function choice<T extends string | number | undefined>(
  name: string,
  title: string,
  value: T,
  choices: readonly T[],
  update: (v: T) => void,
  label: (v: T) => string = (v) => (v === undefined ? dl("auto") : String(v)),
  hint?: string,
) {
  return (
    <label data-tip={hint}>
      {title}
      <select
        name={name}
        value={String(value ?? "")}
        onChange={(e) => update(choices[e.currentTarget.selectedIndex])}
      >
        {choices.map((v) => (
          <option value={String(v ?? "")}>{label(v)}</option>
        ))}
      </select>
    </label>
  );
}

export function numberField(
  name: string,
  title: string,
  value: number | undefined,
  min: number,
  max: number,
  update: (value?: number) => void,
  step = 1,
  fallback = dl("auto"),
  hint?: string,
) {
  return (
    <label data-tip={hint}>
      {title}
      <input
        name={name}
        type="number"
        value={value ?? ""}
        min={min}
        max={max}
        step={step}
        placeholder={fallback}
        onInput={(e) => {
          const n = e.currentTarget.valueAsNumber;
          if (!Number.isFinite(n)) update();
          else if (n >= min && n <= max) update(step === 1 ? Math.round(n) : n);
        }}
        onBlur={(e) => {
          const input = e.currentTarget;
          if (input.value && !input.validity.valid) {
            const n = Math.min(max, Math.max(min, Math.round(input.valueAsNumber / step) * step));
            input.value = String(n);
            update(n);
          }
        }}
      />
    </label>
  );
}

type Props = {
  options: Encoding;
  configure: (patch: Partial<Encoding>) => void;
  caps?: Capabilities;
  advanced: boolean;
};

export function VideoEncoding({ options: o, configure, caps, advanced }: Props) {
  const v = o.tuning ?? {};
  const c = videoControls(o, caps);
  const mode = v.rateControl ?? "auto";
  const lossless = mode === "lossless";
  const fixed = mode === "cqp" || lossless;
  const tune = (patch: VideoTuning) => configure({ tuning: { ...v, ...patch } });
  const profile =
    c.profiles.length > 0 &&
    !(c.cpu && o.codec === "h264" && lossless) &&
    choice(
      "profile",
      dl("profile"),
      v.profile,
      [undefined, ...c.profiles],
      (profile) => tune({ profile, bFrames: profile === "baseline" ? undefined : v.bFrames }),
      (p) => (p === undefined ? dl("auto") : p === "main10" ? "Main 10 · 10-bit" : p),
    );
  if (!c.inter)
    return advanced ? (
      <>
        {profile}
        {o.codec === "webp" &&
          numberField(
            "quality",
            dl("quality"),
            v.quality,
            0,
            100,
            (quality) => tune({ quality }),
            1,
            "85",
          )}
        {c.cpu &&
          (o.codec === "mjpeg" || o.codec === "mpeg2video") &&
          numberField("quality", "Q", v.quality, 2, 31, (quality) => tune({ quality }), 1, "3")}
      </>
    ) : null;
  const showRate = mode === "auto" || mode === "cbr" || mode === "vbr";
  const bitrate = numberField("bitrate", dl("bitrate"), o.bitrate || undefined, 1, 1000000, (n) =>
    configure({ bitrate: n ?? 0 }),
  );
  if (!advanced && mode === "auto") return bitrate;
  return (
    <>
      <h3>{dl("control")}</h3>
      {choice(
        "rateControl",
        dl("rateControl"),
        mode,
        c.modes,
        (rateControl) => {
          const capped = (rateControl === "vbr" && !c.svt) || rateControl === "cqvbr";
          const rate = rateControl === "vbr" || rateControl === "cbr";
          configure({
            bitrate: rate ? o.bitrate || 8000 : 0,
            tuning: {
              ...v,
              rateControl,
              quality: undefined,
              maxBitrate: capped ? Math.max(12000, o.bitrate, v.maxBitrate ?? 0) : undefined,
              ...(c.cpu ? { multipass: undefined } : {}),
              ...(c.qsv && rateControl !== "vbr" ? { lookahead: undefined, aq: undefined } : {}),
              ...(rateControl === "lossless"
                ? {
                    profile: undefined,
                    tune: undefined,
                    multipass: undefined,
                    aq: undefined,
                    aqStrength: undefined,
                    temporalAQ: undefined,
                  }
                : {}),
              ...((rateControl === "lossless" || rateControl === "cqp") && c.cpu
                ? { aq: undefined, aqStrength: undefined }
                : {}),
            },
          });
        },
        (v) => dl(v),
      )}
      {showRate && bitrate}
      {(mode === "cqp" || mode === "crf" || mode === "cqvbr") && (
        <>
          {numberField(
            "quality",
            mode === "cqp" ? dl("qp") : mode === "crf" ? "CRF" : dl("quality"),
            v.quality,
            mode === "cqvbr" || (c.cpu && c.x) || !c.zeroQuality ? 1 : 0,
            c.maxQuality,
            (quality) => tune({ quality }),
            1,
            String(c.quality),
            dl("lower"),
          )}
        </>
      )}
      {(c.svt ? mode === "crf" || !!v.maxBitrate : mode === "vbr" || mode === "cqvbr") &&
        numberField("maxBitrate", dl("maxBitrate"), v.maxBitrate, 1, 1000000, (maxBitrate) =>
          tune({ maxBitrate }),
        )}
      {advanced && (
        <>
          {numberField(
            "keySeconds",
            dl("keySeconds"),
            v.keySeconds ?? (o.keyInterval ? o.keyInterval / o.fps : undefined),
            0,
            600,
            (keySeconds) => configure({ keyInterval: 0, tuning: { ...v, keySeconds } }),
            0.01,
            dl("auto"),
            dl("keyHint"),
          )}
          <h3>{dl("encoderOptions")}</h3>
          {o.codec === "av1" &&
            choice(
              "bitDepth",
              dl("bitDepth"),
              v.bitDepth,
              caps?.main10 || v.bitDepth === 10 ? [undefined, 8, 10] as const : [undefined, 8] as const,
              (bitDepth) => tune({ bitDepth }),
              (depth) => depth ? depth + "-bit" : dl("auto"),
            )}
          {(c.threads || v.threads !== undefined) &&
            numberField("threads", dl("threads"), v.threads, 1, 64, (threads) => tune({ threads }))}
          {(c.parallelism || v.parallelism !== undefined) &&
            numberField("parallelism", dl("parallelism"), v.parallelism, 0, 6,
              (parallelism) => tune({ parallelism }), 1, dl("auto"), dl("parallelismHint"))}
          {!!c.speeds.length &&
            !(c.nv && lossless && !caps?.modern) &&
            choice(
              "speed",
              dl("speed"),
              v.speed ?? c.speed,
              c.speeds,
              (speed) => tune({ speed }),
              (speed) => (c.nv && caps?.modern ? speed.toUpperCase() + " · " + dl(speed) : speed),
              c.svt ? dl("svtPresetHint") : undefined,
            )}
          {(!!c.tunes.length || !!v.tune) &&
            !lossless &&
            choice(
              "tune",
              dl("tune"),
              v.tune,
              [undefined, ...c.tunes],
              (tuneName) => tune({ tune: tuneName }),
              (value) => value === "psnr" || value === "ssim" ? value.toUpperCase()
                : value ? dl(value === "animation" ? "animationTune" : value) : dl("auto"),
            )}
          {c.nv &&
            !lossless &&
            choice(
              "multipass",
              dl("multipass"),
              v.multipass ?? "disabled",
              caps?.modern
                ? (["disabled", "qres", "fullres"] as const)
                : (["disabled", "legacy"] as const),
              (multipass) => tune({ multipass }),
              (id) => dl(id),
            )}
          {c.cpu &&
            (c.x || o.codec === "vp9") &&
            mode === "vbr" &&
            choice(
              "multipass",
              dl("multipass"),
              v.multipass ?? "disabled",
              ["disabled", "twopass"] as const,
              (multipass) => tune({ multipass }),
              (id) => dl(id),
              dl("passHint"),
            )}
          {profile}
          {caps?.bFrames &&
            v.profile !== "baseline" &&
            numberField("bFrames", dl("bFrames"), v.bFrames, 0, 4, (bFrames) => tune({ bFrames }))}
          {caps?.lookahead && (!c.qsv || mode === "vbr") && (
            <>
              <label class="dl-check">
                <input
                  name="lookahead"
                  type="checkbox"
                  checked={!!v.lookahead}
                  onChange={() => tune({ lookahead: v.lookahead ? undefined : 16 })}
                />
                {dl(c.cpu ? "customLookahead" : "lookahead")}
              </label>
              {v.lookahead !== undefined &&
                numberField(
                  "lookaheadFrames",
                  dl("lookaheadFrames"),
                  v.lookahead,
                  c.cpu && o.codec === "hevc" ? (v.bFrames ?? 4) + 1 : 1,
                  c.maxLookahead,
                  (lookahead) => tune({ lookahead }),
                )}
            </>
          )}
          {caps?.aq && !lossless && !(fixed && c.cpu) && (!c.qsv || mode === "vbr") && (
            <>
              <label class="dl-check">
                <input
                  name="aq"
                  type="checkbox"
                  checked={v.aq ?? (c.cpu && c.x)}
                  onChange={(e) => tune({ aq: e.currentTarget.checked, aqStrength: undefined })}
                />
                {dl(c.nv ? "spatialAQ" : "aq")}
              </label>
              {(v.aq ?? (c.cpu && c.x)) &&
                (c.nv || (c.cpu && c.x)) &&
                numberField(
                  "aqStrength",
                  dl("aqStrength"),
                  v.aqStrength,
                  c.nv ? 1 : 0.1,
                  c.nv ? 15 : 3,
                  (aqStrength) => tune({ aq: true, aqStrength }),
                  c.nv ? 1 : 0.1,
                  c.nv ? "8" : "1",
                )}
            </>
          )}
          {caps?.temporalAQ && !lossless && (
            <label class="dl-check">
              <input
                name="temporalAQ"
                type="checkbox"
                checked={!!v.temporalAQ}
                onChange={() => tune({ temporalAQ: !v.temporalAQ })}
              />
              {dl("temporalAQ")}
            </label>
          )}
        </>
      )}
    </>
  );
}

export function AudioEncoding({ options: o, configure, advanced }: Props) {
  const codec = o.audioCodec === "aac_adts" ? "aac" : o.audioCodec;
  const lossy = ["aac", "mp3", "opus"].includes(codec);
  return (
    <>
      {(advanced || o.audioQuality !== undefined) &&
        (codec === "aac" || codec === "mp3") &&
        choice(
          "audioControl",
          dl("rateControl"),
          o.audioQuality === undefined ? "rate" : "quality",
          ["rate", "quality"] as const,
          (m) =>
            configure({ audioQuality: m === "quality" ? (codec === "mp3" ? 2 : 1) : undefined }),
          (m) => dl(m === "quality" ? "audioVbr" : "audioRate"),
        )}
      {advanced &&
        codec === "aac" &&
        choice(
          "aacCoder",
          dl("aacCoder"),
          o.aacCoder ?? defaultAacCoder,
          ["twoloop", "fast"] as const,
          (aacCoder) => configure({ aacCoder }),
        )}
      {advanced && codec === "opus" && (
        <>
          {choice(
            "opusMode",
            dl("rateControl"),
            o.opusMode ?? "on",
            ["on", "constrained", "off"] as const,
            (opusMode) => configure({ opusMode }),
            (v) => dl(v === "on" ? "vbr" : v === "off" ? "cbr" : v),
          )}
          {choice(
            "opusApplication",
            dl("application"),
            o.opusApplication ?? "audio",
            ["audio", "voip", "lowdelay"] as const,
            (opusApplication) => configure({ opusApplication }),
            (v) => dl(v === "audio" ? "musicMode" : v),
          )}
        </>
      )}
      {lossy &&
        (o.audioQuality === undefined
          ? choice(
              "audioRate",
              dl("bitrate"),
              o.audioRate,
              [...new Set([32, 48, 64, 96, 128, 160, 192, 224, 256, 320, o.audioRate])].sort(
                (a, b) => a - b,
              ),
              (audioRate) => configure({ audioRate }),
            )
          : choice(
              "audioQuality",
              dl("quality"),
              o.audioQuality,
              codec === "mp3" ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] : [0.5, 1, 1.5, 2, 3, 4, 5],
              (audioQuality) => configure({ audioQuality }),
              (v) => String(v) + (v === (codec === "mp3" ? 0 : 5) ? " · " + dl("best") : ""),
            ))}
      {advanced &&
        codec === "flac" &&
        numberField(
          "compression",
          dl("compression"),
          o.compression,
          0,
          12,
          (compression) => configure({ compression }),
          1,
          "5",
        )}
    </>
  );
}
