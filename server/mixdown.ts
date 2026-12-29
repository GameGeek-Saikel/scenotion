import { audioLanes, audioTrackAt } from "../src/narration/lanes.ts";
import fs from "node:fs/promises";
import path from "node:path";
import { cached, cacheKey } from "./mediaCache.ts";
import { channel, targetFor, trackChannels, type AudioChannels } from "../src/narration/audioModel.ts";
import type { Plugin } from "../src/plugins/catalog";
import type { MixFactory } from "../src/plugins/sdk";
import { openMixer } from "./mixProvider.ts";
import type { Studio, Timeline } from "../src/narration/timeline";
import { cutFor } from "../src/narration/languageCuts.ts";
import { encode, mixArgs } from "./media.ts";

export type MixPrefix = { end: number; directory: string };
const blockSize = 8192;
type Limit = { directory: string; frames: number; seconds: string };

// Process the original timeline from zero so fades, compressor history and
// sidechains have the same state at the in point. Leave a block after the
// requested out point for timestamp rounding. The muxer trims the exact range.
function mixLimit(track: Timeline, rate: number, prefix?: MixPrefix): Limit | undefined {
  if (!prefix || !Number.isFinite(prefix.end) || prefix.end <= 0) return;
  const frames = (Math.ceil(prefix.end * rate / blockSize) + 1) * blockSize;
  // When less than a quarter can be skipped, keep the complete mix for subsequent jobs.
  if (!Number.isSafeInteger(frames) || frames >= track.audioEnd * rate * 0.75) return;
  return { directory: prefix.directory, frames, seconds: (frames / rate).toFixed(6) };
}

async function cachedAudio(file: string, limit: Limit | undefined, build: (temp: string) => Promise<void>) {
  if (!limit) return cached(file, build);
  // Reuse complete editor files. Partial files only live in the export's
  // scratch directory and must never satisfy a later full-length request.
  const complete = await fs.stat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (complete?.isFile()) return file;
  return cached(path.join(limit.directory, "prefix-" + limit.frames + "-" + path.basename(file)), build);
}

export function dryTrack(state: Studio, locale: string, lane: number) {
  const track = state.tracks[locale];
  if (!audioTrackAt(track, lane)?.disabled) return track;
  const originals = cutFor(state.script, locale).originals;
  return {
    ...track,
    clips: track.clips.map(c => ({ ...c, muted: false })),
    originals: track.originals.map((c, i) => ({ ...c, muted: !!originals?.[i]?.muted })),
  };
}

function stemPlan(directory: string, track: Timeline, lane: number, resolve?: (file: string) => string) {
  const args = mixArgs(
    directory,
    {
      ...track,
      clips: track.clips.filter((c) => c.lane === lane),
      originals: track.originals.filter((c) => c.lane === lane),
    },
    "stem",
    trackChannels(audioTrackAt(track, lane), track.settings?.channels),
    resolve,
  );
  if (!args) return null;
  const file = path.join(directory, "stem-" + cacheKey(args) + ".f32");
  return { file, args };
}

export function stem(directory: string, track: Timeline, lane: number, resolve?: (file: string) => string, limit?: Limit) {
  const plan = stemPlan(directory, track, lane, resolve);
  return plan && cachedAudio(plan.file, limit, temp =>
    encode([...plan.args.slice(0, -1), ...(limit ? ["-t", limit.seconds] : []), "-f", "f32le", temp]));
}

function mixPlan(directory: string, track: Timeline, resolve?: (file: string) => string, plugin?: Plugin) {
  const args = mixArgs(directory, track, "mix", undefined, resolve);
  if (!args) return null;
  const lanes = audioLanes(track.audioCount, track.narration);
  const mixes = lanes.map((lane) => audioTrackAt(track, lane)?.mix);
  const channelFormats = lanes.map((lane) => audioTrackAt(track, lane)?.channels);
  const file = path.join(
    directory,
    "mix-" +
      cacheKey([
        6, plugin?.id, plugin?.digest ?? plugin?.version,
        args,
        track.clips.map((c) => c.lane),
        track.originals.map((c) => c.lane),
        mixes,
        channelFormats,
        track.master,
        targetFor(track.settings),
      ]) +
      ".wav",
  );
  return { file, args, lanes, mixes, channelFormats };
}

export function audioCacheNames(directory: string, state: Studio, locale: string, resolve: (file: string) => string, plugin?: Plugin) {
  const track = state.tracks[locale];
  const names = new Set<string>();
  const mix = mixPlan(directory, track, resolve, plugin);
  if (mix) names.add(path.basename(mix.file));
  for (const lane of audioLanes(track.audioCount, track.narration)) {
    const dry = dryTrack(state, locale, lane);
    for (const source of dry === track ? [track] : [track, dry]) {
      const plan = stemPlan(directory, source, lane, resolve);
      if (!plan) continue;
      names.add(path.basename(plan.file));
      names.add(path.basename(plan.file) + ".wav");
    }
  }
  return names;
}

// Read the same interleaved, unclipped PCM used by the editor a block at a time.
export async function mixdown(
  directory: string, track: Timeline, resolve?: (file: string) => string, plugin?: Plugin, prefix?: MixPrefix,
) {
  const plan = mixPlan(directory, track, resolve, plugin);
  if (!plan) return null;
  const { file, args, lanes, mixes, channelFormats } = plan;
  const rate = track.settings?.sampleRate ?? 48000;
  // Third-party processors can have their own block and end-of-stream semantics.
  const limit = plugin?.digest ? undefined : mixLimit(track, rate, prefix);
  return cachedAudio(file, limit, async (temp) => {
    if (!plugin || (!plugin.digest && !track.master && !mixes.some(Boolean) && !channelFormats.some(Boolean))) {
      await encode([...args.slice(0, -1), ...(limit ? ["-t", limit.seconds] : []), temp]);
      return;
    }
    const count = track.settings?.channels ?? 2;
    const target = targetFor(track.settings);
    const size = blockSize,
      bytes = count * 4;
    const inputs: {
      lane: number;
      channels: AudioChannels;
      frames: number;
      fd: fs.FileHandle;
      strip: ReturnType<MixFactory>;
      data: Float32Array;
    }[] = [];
    const raw = temp + ".f32";
    const output = await fs.open(raw, "w");
    let mixer: Awaited<ReturnType<typeof openMixer>> | undefined;
    try {
      mixer = await openMixer(plugin);
      const make = (c = channel()) => mixer!.create(rate, c, target);
      const master = make(track.master);
      for (const lane of lanes) {
        const channels = trackChannels(audioTrackAt(track, lane), count);
        const f = await stem(directory, track, lane, resolve, limit);
        if (f)
          inputs.push({
            lane,
            channels,
            frames: 0,
            fd: await fs.open(f, "r"),
            strip: make(audioTrackAt(track, lane)?.mix),
            data: new Float32Array(size * channels),
          });
      }
      const l = new Float32Array(size),
        r = new Float32Array(size);
      const a = l.slice(),
        b = count === 2 ? new Float32Array(size) : undefined,
        buffer = new Float32Array(size * count);
      const keys = new Map<number, Float32Array>();
      for (const mix of [...(mixes ?? []), track.master]) {
        if (mix?.sidechain !== undefined) keys.set(mix.sidechain, new Float32Array(size));
      }
      // Cached stems can be longer than the output requested by this job.
      let processed = 0;
      while (!limit || processed < limit.frames) {
        a.fill(0);
        b?.fill(0);
        let frames = 0;
        // Read all dry inputs first so a later track can drive an earlier compressor.
        for (const input of inputs) {
          const { channels, data } = input;
          input.frames = (await input.fd.read(data)).bytesRead / (channels * 4);
          const key = keys.get(input.lane);
          if (key) {
            key.fill(0);
            for (let i = 0; i < input.frames; i++)
              key[i] = Math.max(
                Math.abs(data[i * channels]),
                Math.abs(data[i * channels + channels - 1]),
              );
          }
        }
        for (const { lane, channels, data, strip, frames: n } of inputs) {
          if (!n) continue;
          frames = Math.max(frames, n);
          for (let i = 0; i < n; i++) {
            l[i] = data[i * channels];
            if (channels === 2) r[i] = data[i * channels + 1];
          }
          const right = channels === 2 || b ? r : undefined;
          await strip.process(l, right, n, keys.get(audioTrackAt(track, lane)?.mix?.sidechain ?? -1), undefined, channels === 1);
          for (let i = 0; i < n; i++) {
            a[i] += !b && right ? (l[i] + right[i]) / 2 : l[i];
            if (b) b[i] += r[i];
          }
        }
        if (!frames) break;
        await master.process(a, b, frames, keys.get(track.master?.sidechain ?? -1));
        for (let i = 0; i < frames; i++) {
          buffer[i * count] = a[i];
          if (b) buffer[i * count + 1] = b[i];
        }
        await output.writeFile(Buffer.from(buffer.buffer, 0, frames * bytes));
        processed += frames;
      }
      await output.close();
      await encode(["-f", "f32le", "-ar", String(rate), "-ac", String(count), "-i", raw, temp]);
    } finally {
      await mixer?.close();
      await output.close();
      await Promise.all(inputs.map((i) => i.fd.close()));
      await fs.rm(raw, { force: true });
    }
  });
}
