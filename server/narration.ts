import { servers } from "./builtinEntries.generated.ts";
import { compareTranscript } from "../src/narration/transcription.ts";
import { fitsClip, regionMedia } from "../src/narration/localizedMedia.ts";
import { commitCut, cutFor } from "../src/narration/languageCuts.ts";
import { pluginCatalog, changePlugins, clientModule, planFor, pluginImage } from "./plugins.ts";
import { requirePlugins } from "./pluginPolicy.ts";
import { ids, provider } from "../src/plugins/catalog.ts";
import { cpuCodecs } from "../src/plugins/media.ts";
import { VOICE_LANE } from "../src/narration/lanes.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Plugin } from "vite";
import {
  localeFolder,
  isSafeId,
  isTrackLocked,
  normalizeTakePatch,
  videoLanguages,
  type NarrationLocale,
  captionSource,
  setCaptionText,
  type TakeManifest,
  type VoiceTake,
  type VoiceTakePatch,
} from "../src/narration/model.ts";

import {
  HttpError,
  loadManifest,
  saveManifest,
  loadScript,
  mediaRoot, mediaFile, originalFile, resolveMedia, saveLibrary,
  saveScript,
  setTrackLock,
  validateScript, validateEdit,
  studio,
  mix,
  presets,
  atomicJson,

  loadLibrary,
  motionSources,
  mediaLanguages,
} from "./storage.ts";
import { videoLanguage } from "./videoLanguage.ts";
import { basicInput, inspectInput, canReference, audioInputs, videoInputs, durationOf, encode, mediaWaveform, streamDurations, recognize } from "./media.ts";
import { dryTrack, stem } from "./mixdown.ts";
import { proxyFile, proxySettings, sourceAudioFile } from "./mediaCache.ts";
import { cacheRoot, cacheStatus, proxyRoot } from "./timelineCache.ts";
import { watchProjectCaches } from "./projectCache.ts";
import { hardwareInfo, softwareInfo, videoPlan, CodecError } from "./codecs.ts";
import { tryAv1Import } from "./importAv1.ts";
import { serveFrames } from "./frames.ts";
import { subtitles, timeline } from "../src/narration/timeline.ts";
import { moveSound } from "../src/narration/links.ts";
import { receiveFrame } from "./frameTransport.ts";
import { queue, renderJob, startRender, updateQueue } from "./render.ts";
import { catalog, coverPath, libraryAction } from "./library.ts";
import { atomicWrite } from "./files.ts";
import { maxStoryImageBytes } from "../src/narration/storyboard.ts";
import { storeImage, imageFile } from "./storyImages.ts";
import { managed, projectExports, projectFolder, loadDocument, registry, saveRegistry, updateDocument } from "./projectFiles.ts";
import { chooseFolder, pickerStart } from "./delivery.ts";
import { createReadStream, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import type { NarrationScript } from "../src/narration/model.ts";

const ROUTE = "/__scenotion/narration";
const MAX_AUDIO_BYTES = 64 * 1024 * 1024;
const MAX_JSON_BYTES = 16 * 1024 * 1024;

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value);
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.end(body);
}

async function serveFile(
  request: IncomingMessage,
  response: ServerResponse,
  file: string,
  contentType: string,
): Promise<void> {
  const { size } = await fs.stat(file);
  // A preview decoder may release its byte-range request while stat is pending.
  if (response.destroyed) return;
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
  let start = 0;
  let end = size - 1;
  if (range) {
    start = Number(range[1]);
    end = range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    if (start > end || start >= size) {
      response.statusCode = 416;
      response.setHeader("Content-Range", "bytes */" + size);
      response.end();
      return;
    }
  }
  response.setHeader("Content-Type", contentType);
  response.setHeader("Accept-Ranges", "bytes");
  response.setHeader("Content-Length", end - start + 1);
  if (range) {
    response.statusCode = 206;
    response.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + size);
  }
  if (size === 0 || request.method === "HEAD") return void response.end();
  try {
    await pipeline(createReadStream(file, { start, end }), response);
  } catch (error) {
    // Seeking or changing scenes can cancel a media request before the first byte.
    if (response.destroyed && (error as NodeJS.ErrnoException).code === "ERR_STREAM_PREMATURE_CLOSE") return;
    throw error;
  }
}

function sendError(response: ServerResponse, error: unknown): void {
  if (response.headersSent) return;
  if (error instanceof CodecError) return sendJson(response, 415, { error: error.message });
  if (error instanceof HttpError) {
    sendJson(response, error.status, { error: error.message });
    return;
  }
  console.error("[scenotion:narration]", error);
  sendJson(response, 500, { error: "Narration request failed." });
}

async function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) {
      throw new HttpError(413, "Narration payload is too large.");
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const body = await readBody(request, MAX_JSON_BYTES);
  try {
    const parsed = JSON.parse(body.toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("expected object");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "Invalid JSON body.");
  }
}

function projectParam(value: string | null): string {
  if (!value || !isSafeId(value)) {
    throw new HttpError(400, "Invalid project id.");
  }
  return value;
}

function localeParam(value: string | null): NarrationLocale {
  const locale = videoLanguage(value);
  if (!locale) {
    throw new HttpError(400, "Invalid narration locale.");
  }
  return locale;
}

function lineParam(value: string | null): string {
  if (!value || !isSafeId(value)) {
    throw new HttpError(400, "Invalid line id.");
  }
  return value;
}

function lineTakes(manifest: TakeManifest, lineId: string): VoiceTake[] {
  return manifest.lines[lineId]?.takes ?? [];
}

function findTake(
  manifest: TakeManifest,
  lineId: string,
  takeId: string,
): VoiceTake | undefined {
  return lineTakes(manifest, lineId).find((take) => take.id === takeId);
}

async function audioPath(
  project: string,
  locale: NarrationLocale,
  take: VoiceTake,
): Promise<string> {
  const root = path.join(mediaRoot(project), localeFolder(locale));
  const file = path.join(root, take.file);
  const relative = path.relative(root, file);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new HttpError(400, "Invalid take file.");
  }
  return file;
}

async function handleManifest(url: URL, response: ServerResponse): Promise<void> {
  const project = projectParam(url.searchParams.get("project"));
  const locale = localeParam(url.searchParams.get("locale"));
  const script = await loadScript(project);
  const manifest = await loadManifest(project, locale);
  sendJson(response, 200, {
    project,
    locale,
    lines: script.lines,
    takes: manifest.lines,
  });
}

async function handleAudio(url: URL, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const project = projectParam(url.searchParams.get("project"));
  const locale = localeParam(url.searchParams.get("locale"));
  const lineId = lineParam(url.searchParams.get("line"));
  const takeId = url.searchParams.get("take");
  if (!takeId) throw new HttpError(400, "Missing take id.");
  const manifest = await loadManifest(project, locale);
  const take = findTake(manifest, lineId, takeId);
  if (!take) throw new HttpError(404, "Take not found.");
  const file = await audioPath(project, locale, take);
  response.setHeader("Cache-Control", "no-store");
  try {
    await serveFile(request, response, file, take.mimeType);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new HttpError(404, "Take file not found.");
    throw error;
  }
}

async function uploadTake(url: URL, request: IncomingMessage | Buffer) {
  const project = projectParam(url.searchParams.get("project"));
  const locale = localeParam(url.searchParams.get("locale"));
  const lineId = lineParam(url.searchParams.get("line"));
  const script = await loadScript(project);
  if (!script.lines.some((line) => line.id === lineId)) {
    throw new HttpError(404, "Narration line not found.");
  }
  const manifest = await loadManifest(project, locale);
  const clip = timeline(script, manifest).clips.find((item) => item.id === lineId);
  if (isTrackLocked(script.trackLocks, "audio", clip?.lane))
    throw new HttpError(423, "The audio track is locked.");
  const directory = path.join(mediaRoot(project), localeFolder(locale));
  await fs.mkdir(directory, { recursive: true });
  const id = "take-" + randomBytes(12).toString("hex");
  const file = id + ".wav";
  const dest = path.join(directory, file);
  const session = url.searchParams.get("session");
  const source = session ? recordingPath(url) : path.join(directory, id + ".tmp");
  if (!session) {
    const body = Buffer.isBuffer(request) ? request : await readBody(request, MAX_AUDIO_BYTES);
    if (body.length > MAX_AUDIO_BYTES) throw new HttpError(413, "Recording too large");
    if (!body.length) throw new HttpError(400, "Empty audio payload.");
    await fs.writeFile(source, body);
  }
  try {
    if (!session && !planFor(await pluginCatalog(project)).active.some(p => p.id === ids.formats)) {
      const input = await inspectInput(source, true);
      const name = url.searchParams.get("name") ?? "";
      // The recorder retries a failed chunk transfer as a single browser recording.
      const recording = !name && url.searchParams.has("duration") &&
        input.streams.every(s => s.codec_type === "audio" && ["opus", "pcm_f32le", "aac"].includes(s.codec_name));
      if (!recording && !basicInput(input, name, true)) requirePlugins([ids.formats]);
    }
    await encode([
      "-protocol_whitelist",
      "file,pipe",
      "-format_whitelist",
      audioInputs,
      "-i",
      source,
      "-vn",
      "-map",
      "0:a:0",
      "-ar",
      String(script.settings?.sampleRate ?? 48000),
      "-c:a",
      script.settings?.pcm ?? "pcm_s16le",
      dest,
    ]);
  } catch (e) {
    if (!session) await fs.rm(source, { force: true });
    if (e instanceof HttpError) throw e;
    throw new HttpError(422, "Cannot decode the recording. Check the audio stream.");
  }
  const duration = await durationOf(dest);
  const takes = lineTakes(manifest, lineId);
  for (const previous of takes) previous.active = false;
  const take: VoiceTake = {
    id,
    lineId,
    locale,
    file,
    mimeType: "audio/wav",
    duration,
    size: (await fs.stat(dest)).size,
    scriptText: script.lines.find((line) => line.id === lineId)?.text[locale]?.trim() ?? "",
    createdAt: new Date().toISOString(),
    offset: 0,
    trimStart: 0,
    trimEnd: duration,
    gainDb: 0,
    fadeIn: 0,
    fadeOut: 0,
    active: true,
  };
  if (!manifest.lines[lineId]) manifest.lines[lineId] = { takes: [] };
  manifest.lines[lineId].takes.push(take);
  try {
    await saveManifest(manifest);
  } catch (e) {
    await fs.rm(dest, { force: true });
    if (!session) await fs.rm(source, { force: true });
    throw e;
  }
  await fs.rm(source, { force: true });
  return { take };
}

async function patchTake(body: Record<string, unknown>) {
  const project = projectParam(String(body.project ?? ""));
  const locale = localeParam(String(body.locale ?? ""));
  const lineId = lineParam(String(body.lineId ?? ""));
  const takeId = String(body.takeId ?? "");
  if (body.revision !== undefined && (await studio(project)).revision !== body.revision) {
    throw new HttpError(409, "Project changed. Refresh and retry.");
  }
  const manifest = await loadManifest(project, locale);
  const takes = lineTakes(manifest, lineId);
  const index = takes.findIndex((take) => take.id === takeId);
  if (index < 0) throw new HttpError(404, "Take not found.");
  const patch: VoiceTakePatch = {};
  for (const key of [
    "offset",
    "trimStart",
    "trimEnd",
    "gainDb",
    "fadeIn",
    "fadeOut",
  ] as const) {
    if (body[key] !== undefined) patch[key] = Number(body[key]);
  }
  if (typeof body.active === "boolean") patch.active = body.active;
  const updated = normalizeTakePatch(takes[index], patch);
  if (updated.trimEnd <= updated.trimStart) throw new HttpError(400, "Empty trim.");
  if (updated.active) {
    for (const take of takes) take.active = take.id === updated.id;
  }
  takes[index] = updated;
  manifest.lines[lineId].takes = takes;
  await saveManifest(manifest);
  return { take: updated };
}

async function handleDelete(url: URL, response: ServerResponse): Promise<void> {
  const project = projectParam(url.searchParams.get("project"));
  const locale = localeParam(url.searchParams.get("locale"));
  const lineId = lineParam(url.searchParams.get("line"));
  const takeId = url.searchParams.get("take");
  if (!takeId) throw new HttpError(400, "Missing take id.");
  const manifest = await loadManifest(project, locale);
  const takes = lineTakes(manifest, lineId);
  const index = takes.findIndex((take) => take.id === takeId);
  if (index < 0) throw new HttpError(404, "Take not found.");
  const [removed] = takes.splice(index, 1);
  if (removed.active && takes.length > 0) takes[0].active = true;
  manifest.lines[lineId].takes = takes;
  await saveManifest(manifest);
  if (!managed(project)) try {
    await fs.rm(await audioPath(project, locale, removed), { force: true });
  } catch {
    // A missing file should not block metadata cleanup.
  }
  sendJson(response, 200, { deleted: removed.id });
}

function recordingPath(url: URL) {
  const params = url.searchParams;
  const session = params.get("session") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(session)) throw new HttpError(400, "Invalid recording session");
  return path.join(
    mediaRoot(projectParam(params.get("project"))),
    localeParam(params.get("locale")),
    lineParam(params.get("line")) + "." + session + ".part",
  );
}

async function appendChunk(url: URL, request: IncomingMessage, response: ServerResponse) {
  const file = recordingPath(url);
  const offset = Number(url.searchParams.get("offset"));
  const data = await readBody(request, 4 * 1024 * 1024);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const size = (await fs.stat(file).catch(() => null))?.size ?? 0;
  if (size !== offset || !data.length || size + data.length > MAX_AUDIO_BYTES) {
    throw new HttpError(409, "Recording offset or size conflict");
  }
  await fs.appendFile(file, data);
  sendJson(response, 200, { size: size + data.length });
}

async function importFootage(url: URL, request: IncomingMessage | ReturnType<typeof createReadStream>) {
  const project = projectParam(url.searchParams.get("project"));
  const plan = planFor(await pluginCatalog(project));
  const { active } = plan;
  const mediaLocale = url.searchParams.get("mediaLocale");
  if (mediaLocale) {
    if (!provider(plan, "video")) requirePlugins([ids.video]);
    const settings = (await loadScript(project)).settings;
    if (!videoLanguages(settings).includes(localeParam(mediaLocale)))
      throw new HttpError(400, "Unknown video language");
  }
  const formats = active.some(p => p.id === ids.formats);
  const hardware = active.some(p => p.id === ids.hardware);
  const directory = mediaRoot(project);
  const id = "take-" + randomUUID();
  const linked = managed(project) && url.searchParams.has("link");
  let original = "";
  if (linked) {
    if (!("headers" in request)) throw new HttpError(403, "Use the file picker");
    requireUI(request);
    original = await chooseFolder(await readJson(request), new AbortController().signal,
      url.searchParams.has("audio") ? "audio" : "video");
    if (!original) return null;
  }
  const source = original || path.join(directory, id + ".tmp");
  const audioOnly = url.searchParams.get("audio") === "1";
  const file = id + (audioOnly ? ".m4a" : ".mp4");
  const movie = path.join(directory, file);
  const name = path.basename(original || url.searchParams.get("name") || file).slice(0, 255);
  const bytesLimit = 2 * 1024 ** 3;
  if ("headers" in request && Number(request.headers["content-length"]) > bytesLimit)
    throw new HttpError(413, "2 GB limit");
  await fs.mkdir(directory, { recursive: true });
  let bytes = 0;
  try {
    if (!original) await pipeline(
      request,
      async function* (chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          bytes += chunk.length;
          if (bytes > bytesLimit) throw new HttpError(413, "2 GB limit");
          yield chunk;
        }
      },
      createWriteStream(source),
    );
    const previewAv1 = !audioOnly && formats && url.searchParams.get("av1") === "1";
    const needsProbe = original || !formats || (!audioOnly && active.some(p => p.provides?.includes("color")));
    const input = needsProbe || previewAv1 ? await inspectInput(source, audioOnly).catch(() => {
      if (needsProbe) throw new HttpError(422, "Cannot decode media");
    }) : undefined;
    if (!formats && input && !basicInput(input, name, audioOnly)) requirePlugins([ids.formats]);
    const picture = input?.streams.find(s => s.codec_type === "video" && !s.disposition?.attached_pic);
    const managedColor = !audioOnly && active.some(p => p.id === ids.color);
    const highDepth = managedColor && picture && (/p(?:10|12|14|16)|p010|p016|rgb48|rgba64/.test(picture.pix_fmt ?? "") ||
      ["smpte2084", "arib-std-b67"].includes(picture.color_transfer ?? ""));
    const copyVideo = highDepth && ["hevc","av1","h264","vp9"].includes(picture!.codec_name);
    const direct = !!original && !!input && canReference(input, original, audioOnly);
    const codecs = direct || audioOnly || !hardware ? cpuCodecs : (await loadScript(project)).settings?.codecs;
    const remux = previewAv1 && !direct && !copyVideo && input
      ? await tryAv1Import(source, movie, input, hardware ? codecs : undefined) : undefined;
    if (!direct && !remux) {
      const plan = await videoPlan({
        resources: codecs,
        decoder: highDepth ? "cpu" : codecs?.importDecoder,
        encoder: highDepth ? "cpu" : codecs?.importEncoder,
        input: source,
        inputCodec: copyVideo || audioOnly ? undefined : picture?.codec_name,
        intermediate: true,
      });
      await encode(
        [
          "-protocol_whitelist",
          "file,pipe",
          "-format_whitelist",
          audioOnly ? audioInputs : videoInputs,
          ...(audioOnly ? [] : plan.decode),
          "-i",
          source,
          ...(audioOnly
            ? ["-vn", "-map", "0:a:0"]
            : [
                "-map",
                "0:v:0",
                "-map",
                "0:a?",
                ...(copyVideo ? ["-c:v", "copy"] : [
                  "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2" + plan.upload,
                  ...(highDepth ? ["-c:v", "libx265", "-pix_fmt", "yuv420p10le", "-crf", "12", "-tag:v", "hvc1"] : plan.encode),
                  "-g", "24",
                ]),
              ]),
          "-c:a",
          "aac",
          "-ar",
          "48000",
          "-movflags",
          "+faststart",
          movie,
        ],
        plan.env,
      ).catch(() => {
        if (plan.env) throw new CodecError("Hardware transcode failed");
        throw new HttpError(422, audioOnly ? "Cannot decode audio" : "Cannot decode video");
      });
    }
    const colorTags = [picture?.color_primaries, picture?.color_transfer, picture?.color_space].filter(Boolean).join(" / ");
    const asset = { name, file, ...(mediaLocale && { locale: mediaLocale }),
      ...(original && { originalPath: original, direct }),
      ...(remux ?? await streamDurations(direct ? original : movie)),
      ...(colorTags && { colorTags, primaries: picture?.color_primaries, transfer: picture?.color_transfer, colorMatrix: picture?.color_space }) };
    const grant = async () => {
      if (original) await saveRegistry({ grants: { ...registry.grants, [project + "/" + file]: original } });
    };
    const library = await loadLibrary(project);
    const replace = url.searchParams.get("replace");
    if (replace && original) {
      const old = library.find(item => item.file === replace);
      if (!old || !!old.audioOnly !== !!asset.audioOnly) throw new HttpError(400, "Invalid replacement");
      const { script } = await loadDocument(project);
      const board = script.storyboard;
      if (board?.soundtrack === replace || board?.shots.some(shot => shot.audio === replace)) {
        if (!asset.audio) throw new HttpError(409, "The storyboard requires an audio stream.");
        if (board.soundtrack === replace) board.soundtrack = file;
      }
      for (const shot of board?.shots ?? []) {
        if (shot.picture === replace) shot.picture = file;
        if (shot.audio === replace) shot.audio = file;
      }
      const overrides = script.settings?.management?.overrides;
      if (overrides?.[replace]) {
        overrides[file] = overrides[replace];
        delete overrides[replace];
      }
      if (old.locale) asset.locale = old.locale;
      if (script.mediaLocales?.[replace]) {
        script.mediaLocales[file] = script.mediaLocales[replace];
        delete script.mediaLocales[replace];
      }
      for (const clip of [script, ...Object.values(script.languageCuts ?? {})]
        .flatMap(cut => [...(cut.video ?? []), ...(cut.originals ?? [])])) {
        if (clip.source !== replace) continue;
        const limit = "start" in clip ? asset.streams[clip.stream ?? 0]?.duration : asset.duration;
        if (!limit || clip.out > limit + 0.001) throw new HttpError(409, "Replacement is too short or lacks a stream.");
        clip.source = file;
      }
      for (const { bindings, clip, file: previous } of regionMedia(script)) {
        if (previous !== replace) continue;
        if (!fitsClip(clip, asset)) throw new HttpError(409, "Replacement is too short or lacks a stream.");
        bindings[clip.id] = file;
      }
      await grant();
      await updateDocument(project, { script }, library.map(v => v === old ? asset : v));
    } else {
      await grant();
      await saveLibrary(project, [...library, asset]);
    }
    return asset;
  } catch (e) {
    await fs.rm(movie, { force: true });
    throw e;
  } finally {
    if (!original) await fs.rm(source, { force: true });
  }
}

// Keep inter-phrase sound in the original language while exposing each
// recognized phrase as a separate, independently recordable script line.
async function splitFootage(
  script: NarrationScript,
  manifest: TakeManifest,
  source: VoiceTake,
) {
  const locale = manifest.locale;
  const segments = source.transcript!;
  const line = script.lines[0];
  const end = Math.min(line.end, source.duration);
  if (
    segments.length < 2 ||
    segments.length > 1000 ||
    segments.some(
      (s, i) =>
        s.start < 0 ||
        s.start > end - 0.02 ||
        (i > 0 && s.start < segments[i - 1].start + 0.02),
    )
  )
    return;
  const original = await audioPath(script.project, locale, source);
  const lines = [];
  for (const [i, phrase] of segments.entries()) {
    const start = i === 0 ? 0 : phrase.start;
    const stop = segments[i + 1]?.start ?? end;
    const lineId = "phrase-" + (i + 1);
    const id = "take-" + randomUUID();
    const file = id + ".wav";
    const dest = path.join(path.dirname(original), file);
    await encode(["-ss", String(start), "-i", original, "-t", String(stop - start), dest]);
    const duration = stop - start;
    manifest.lines[lineId] = {
      takes: [
        {
          ...source,
          id,
          lineId,
          file,
          duration,
          size: (await fs.stat(dest)).size,
          trimStart: 0,
          trimEnd: duration,
          scriptText: phrase.text,
          transcript: [
            {
              text: phrase.text,
              start: phrase.start - start,
              end: Math.min(stop, phrase.end) - start,
            },
          ],
        },
      ],
    };
    lines.push({
      id: lineId,
      scene: line.scene,
      style: line.styles?.[locale] ?? line.style,
      start,
      end: stop,
      text: { [locale]: phrase.text },
    });
  }
  script.lines = lines;
}

function requireUI(request: IncomingMessage) {
  if (request.headers["content-type"] !== "application/json" ||
      request.headers.origin !== "http://" + request.headers.host ||
      request.headers["sec-fetch-site"] !== "same-origin")
    throw new HttpError(403, "Open Scenotion locally.");
}

async function studioRoute(url: URL, request: IncomingMessage, response: ServerResponse) {
  const route = url.pathname.slice(ROUTE.length);
  const q = url.searchParams;
  const method = request.method;
  if (route === "/frame") {
    await receiveFrame(request);
    response.writeHead(204).end();
    return;
  }
  if (route === "/ai/connection" && method === "POST") {
    requireUI(request);
    return sendJson(response, 200, {
      mcpServers: { scenotion: { command: process.execPath, args: [path.resolve("scripts/mcp.mjs")],
        env: { SCENOTION_PORT: String(request.socket.localPort) } } },
    });
  }
  if (route === "/ai" || route === "/ai/approvals") {
    const ai = await servers.ai();
    if (route === "/ai/approvals") {
      requireUI(request);
      return sendJson(response, 200, ai.approvals(method === "POST" ? await readJson(request) : undefined));
    }
    if (request.headers.origin || request.headers["x-scenotion-client"] !== "mcp")
      throw new HttpError(403, "Use the local MCP transport");
    if (method === "GET") return sendJson(response, 200, await ai.discover());
    if (method !== "POST") throw new HttpError(405, "Expected an MCP tool call");
    const input = await readJson(request);
    try {
      const result = await ai.invoke({ uploadTake, importFootage, patchTake, transcribeTake }, request.socket.localPort!, input);
      return sendJson(response, 200, { result });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(422, error instanceof Error ? error.message.slice(0, 1000) : "AI operation failed");
    }
  }
  if (route === "/plugins/image" && method === "GET") {
    const { bytes, type } = await pluginImage(q.get("digest") ?? "", q.get("name") ?? "");
    response.setHeader("Content-Type", type);
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    return response.end(bytes);
  }
  if (route === "/plugins" || route === "/plugins/module") {
    const project = q.has("project") ? projectParam(q.get("project")) : undefined;
    if (method === "GET" && route === "/plugins/module") {
      const code = await clientModule(project, q.get("digest") ?? "", q.get("target") ?? "");
      response.setHeader("Content-Type", "text/javascript");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      return response.end(code);
    }
    if (method === "GET") return sendJson(response, 200, await pluginCatalog(project));
    requireUI(request);
    return sendJson(response, 200, await changePlugins(await readJson(request), project));
  }
  if (route === "/library") {
    if (method === "GET") return sendJson(response, 200, await catalog());
    requireUI(request);
    return sendJson(response, 200, await libraryAction(await readJson(request)));
  }
  if (route === "/collect" && method === "POST") {
    requireUI(request);
    const id = projectParam(q.get("project"));
    const list = await loadLibrary(id);
    const asset = list.find(a => a.file === q.get("file"));
    const source = asset && originalFile(id, asset);
    if (!asset || !source || asset.collected) throw new HttpError(400, "Relink first");
    const ext = path.extname(source);
    asset.collected = randomUUID() + (/^\.[a-z0-9]{1,12}$/i.test(ext) ? ext : ".bin");
    const dest = path.join(projectFolder(id), "Originals", asset.collected);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(source, dest, fs.constants.COPYFILE_EXCL);
    await saveLibrary(id, list);
    return sendJson(response, 200, {});
  }
  if (route === "/cover") {
    const id = projectParam(q.get("project"));
    const doc = await loadDocument(id);
    const target = coverPath(id, doc.revision);
    if (method === "GET") return serveFile(request, response, target, "image/jpeg");
    requireUI(request);
    const { image, revision } = await readJson(request);
    if (revision !== (await studio(id)).revision || typeof image !== "string" ||
        !image.startsWith("data:image/jpeg;base64,") || image.length > 1000000)
      throw new HttpError(409, "Stale or invalid cover");
    await atomicWrite(target, Buffer.from(image.split(",")[1], "base64"));
    await atomicJson(path.join(projectFolder(id), "Cache/cover.json"), { revision: doc.revision });
    return sendJson(response, 200, { cover: String(doc.revision) });
  }
  if (method === "GET" && ["/hardware", "/resources", "/export-devices", "/codecs"].includes(route)) {
    const project = q.has("project") ? projectParam(q.get("project")) : undefined;
    const { active } = planFor(await pluginCatalog(project));
    const scan = active.some(p => p.id === ids.hardware) ? hardwareInfo : softwareInfo;
    const detected = await scan(q.get("refresh") === "1");
    const info = active.some(p => p.id === ids.formats) ? detected : {
      ...detected,
      devices: detected.devices.map(d => ({
        ...d, vulkanProres: undefined, encode: d.encode.filter(c => c === "h264"), decode: d.decode.filter(c => c === "h264"),
      })),
      outputs: detected.outputs.filter(d => d.codecs.h264).map(d => ({ ...d, codecs: { h264: d.codecs.h264 } })),
    };
    if (route === "/resources") return sendJson(response, 200, info.system);
    if (route === "/export-devices") return sendJson(response, 200, info.outputs);
    if (route === "/codecs") return sendJson(response, 200, info.devices);
    return sendJson(response, 200, info);
  }
  if (route === "/presets" && (method === "GET" || method === "PUT")) {
    const project = q.has("project") ? projectParam(q.get("project")) : undefined;
    if (!provider(planFor(await pluginCatalog(project)), "audio"))
      requirePlugins([ids.audio]);
    return sendJson(
      response,
      200,
      await presets(method === "PUT" ? await readJson(request) : undefined),
    );
  }
  if (method === "POST" && route === "/chunk") return appendChunk(url, request, response);
  if (method === "POST" && route === "/footage") return sendJson(response, 201, await importFootage(url, request));
  if (method === "GET" && route === "/job")
    return sendJson(response, 200, renderJob(q.get("id")));
  if (method === "POST" && route === "/folder") {
    if (request.headers["content-type"] !== "application/json") throw new HttpError(400, "Expected JSON");
    if (request.headers.origin !== "http://" + request.headers.host || request.headers["sec-fetch-site"] !== "same-origin")
      throw new HttpError(403, "Open the folder picker from Scenotion.");
    response.setHeader("Cache-Control", "no-store");
    const controller = new AbortController();
    response.once("close", () => controller.abort());
    const input = await readJson(request);
    let initial: string | undefined;
    if (q.has("project")) {
      const id = projectParam(q.get("project"));
      const fallback = projectExports(id);
      initial = pickerStart(input.folder, fallback, registry.grants[id + "/export"]);
      if (initial === fallback) {
        // Backups omit rendered files and may not contain an Exports directory.
        await loadDocument(id);
        await fs.mkdir(fallback, { recursive: true });
      }
    }
    const folder = await chooseFolder(input, controller.signal, undefined, initial);
    if (!response.destroyed) return sendJson(response, 200, { folder });
    return;
  }
  if (method === "GET" && route === "/result") {
    const file = renderJob(q.get("id")).files[Number(q.get("index"))];
    if (!file) throw new HttpError(404, "Unknown output");
    response.setHeader("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(path.basename(file)));
    return serveFile(request, response, file, "application/octet-stream");
  }
  const project = projectParam(q.get("project"));
  if (route === "/native-frame" && method === "POST") {
    requireUI(request);
    const { nativeFrame } = await import("./nativeMotion.ts");
    const {bytes,format} = await nativeFrame(project, await readJson(request), studio, request.headers.accept === "video/h264, image/png");
    response.writeHead(200, {"Content-Type":format,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
    response.end(bytes);
    return;
  }
  if (route === "/source-proxy" && method === "POST") {
    const { beginSourceProxy, uploadSourceProxy } = await import("./sourceProxy.ts");
    const token = request.headers["x-scenotion-proxy"];
    if (typeof token === "string") {
      if (request.headers.origin !== "http://" + request.headers.host || request.headers["sec-fetch-site"] !== "same-origin" ||
          request.headers["content-type"] !== "application/octet-stream")
        throw new HttpError(403, "Upload proxies from the editor");
      await uploadSourceProxy(project, token, q, await readBody(request, 8 * 1024 * 1024));
      return sendJson(response, 200, {});
    }
    requireUI(request);
    const { file, height, revision } = await readJson(request);
    const snapshot = await studio(project);
    if (snapshot.revision !== revision || typeof file !== "string" || typeof height !== "number")
      throw new HttpError(409, "Stale proxy request");
    return sendJson(response, 200, await beginSourceProxy(snapshot, file, height));
  }
  if (route === "/preview-cache") {
    if (method === "POST") {
      requireUI(request);
      return sendJson(response, 200, await cacheStatus(await studio(project), request.socket.localPort!, await readJson(request)));
    }
    const key = q.get("key") ?? "";
    if (method !== "GET" || !/^[a-f0-9]{64}$/.test(key)) throw new HttpError(400, "Invalid preview key");
    return serveFile(request, response, path.join(cacheRoot(project), key + ".mp4"), "video/mp4");
  }
  if (route === "/mix-levels" && method === "POST") {
    requireUI(request);
    const state = await studio(project);
    if ((await readJson(request)).revision !== state.revision) throw new HttpError(409, "Stale revision");
    const { measureMixes } = await import("./mixLevels.ts");
    return sendJson(response, 200, await measureMixes(state));
  }
  if (route === "/storyboard-image" || route === "/cover-image" || route === "/grade-image") {
    const owner = route === "/cover-image" ? ids.cover : route === "/grade-image" ? ids.color : ids.storyboard;
    const folder = owner === ids.cover ? "Covers" : owner === ids.color ? "Stills" : "Storyboard";
    if (!planFor(await pluginCatalog(project)).active.some(p => p.id === owner)) requirePlugins([owner]);
    if (method === "POST") {
      if (request.headers.origin !== "http://" + request.headers.host || request.headers["sec-fetch-site"] !== "same-origin")
        throw new HttpError(403, "Import images from the editor");
      const image = await storeImage(mediaRoot(project), q.get("name") ?? "", await readBody(request, maxStoryImageBytes), folder);
      return sendJson(response, 201, image);
    }
    if (method === "GET") {
      const { source, mime } = await imageFile(mediaRoot(project), q.get("file") ?? "", folder, q.get("thumb") === "1");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      return serveFile(request, response, source, mime);
    }
    throw new HttpError(405, "Use GET or POST");
  }
  if (route === "/queue") {
    if (method === "GET") return sendJson(response, 200, queue(project));
    if (method === "POST") return sendJson(response, 200,
      updateQueue(await studio(project), request.socket.localPort!, await readJson(request)));
  }
  if (route === "/lut") {
    if (!provider(planFor(await pluginCatalog(project)), "color")) requirePlugins([ids.color]);
    const dir = path.join(mediaRoot(project), "luts");
    if (method === "POST") {
      const { parseCube } = await import("../src/narration/color.ts");
      const input = await readBody(request, 16 * 1024 * 1024);
      let parsed;
      try {
        parsed = parseCube(input.toString("utf8"));
      } catch {
        throw new HttpError(400, "Invalid .cube LUT");
      }
      const id = createHash("sha256").update(parsed.bytes).digest("hex");
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, id + ".rgb"), parsed.bytes);
      return sendJson(response, 201, { id });
    }
    const id = q.get("id") ?? "";
    if (method === "GET" && /^[a-f0-9]{64}$/.test(id))
      return serveFile(
        request,
        response,
        path.join(dir, id + ".rgb"),
        "application/octet-stream",
      );
    throw new HttpError(400, "Invalid LUT");
  }
  if (method === "GET" && route === "/stem" && q.has("file")) {
    const file = q.get("file")!;
    if (!/^stem-[a-f0-9]{64}\.f32$/.test(file)) throw new HttpError(400, "Invalid stem");
    return serveFile(
      request,
      response,
      path.join(mediaRoot(project), localeFolder(localeParam(q.get("locale"))), file),
      "application/octet-stream",
    );
  }
  if (method === "GET" && (route === "/waveform" || route === "/source-audio")) {
    const asset = (await loadLibrary(project)).find((v) => v.file === q.get("file"));
    const index = Number(q.get("stream") ?? 0);
    const duration = asset?.streams?.[index]?.duration ??
      (index === 0 ? (asset?.audioDuration ?? asset?.duration) : undefined);
    if (!asset?.audio || asset.offline || !Number.isInteger(index) || index < 0 ||
        !/^take-[a-f0-9-]+\.(?:m4a|mp4)$/.test(asset.file) || !duration)
      throw new HttpError(404, "Unknown audio stream");
    const file = mediaFile(project, asset);
    if (route === "/source-audio") {
      const direct = !asset.direct && asset.audioOnly && !index && (asset.streams?.length ?? 1) === 1 && asset.file.endsWith(".m4a");
      const directory = proxyRoot(project);
      return serveFile(request, response, direct ? file : await sourceAudioFile(file, index, directory), "audio/mp4");
    }
    return sendJson(response, 200, await mediaWaveform(file, index, duration));
  }
  const state = await studio(project);
  if (method === "GET" && route === "/studio") {
    const data = state.plugins?.enabled.includes(ids.ai)
      ? (await import("../plugins/ai/src/server/plan.ts")).withPicturePlans(state) : state;
    return sendJson(response, 200, q.has("motions") ? { ...data, motions: await motionSources(project) } : data);
  }
  if (method === "POST" && route === "/track-lock") {
    if (request.headers.origin !== "http://" + request.headers.host || request.headers["sec-fetch-site"] !== "same-origin")
      throw new HttpError(403, "Track locks can only be changed from the timeline.");
    const { revision, kind, lane, locked } = await readJson(request);
    if (revision !== state.revision) throw new HttpError(409, "Project changed. Refresh and retry.");
    if (typeof locked !== "boolean" || typeof lane !== "number" || !Number.isInteger(lane) || lane < 0 || lane > VOICE_LANE || (lane === VOICE_LANE && kind !== "audio"))
      throw new HttpError(400, "Invalid track lock.");
    if (kind !== "audio" && kind !== "video" && kind !== "caption")
      throw new HttpError(400, "Invalid track kind.");
    const count = kind === "audio" || kind === "video"
      ? Math.max(...Object.values(state.tracks).map((track) => kind === "audio" ? track.audioCount : track.videoCount))
      : 1;
    if (lane !== VOICE_LANE && lane >= count && !(kind === "audio" || kind === "video" ? state.script.trackLocks?.[kind]?.includes(lane) : false))
      throw new HttpError(400, "Track not found.");
    await setTrackLock(state.script, kind, lane, locked);
    return sendJson(response, 200, await studio(project));
  }
  if (method === "GET" && route === "/pending") {
    const pending: string[] = [];
    for (const language of await mediaLanguages(project)) {
      const directory = path.join(mediaRoot(project), localeFolder(language));
      for (const file of await fs.readdir(directory).catch(() => [])) {
        if (!/^[a-z0-9_-]+\.[a-f0-9-]{36}\.part$/.test(file)) continue;
        const stat = await fs.stat(path.join(directory, file));
        if (stat.size && Date.now() - stat.mtimeMs > 3000) pending.push(language + "." + file);
      }
    }
    return sendJson(response, 200, pending);
  }
  if (method === "GET" && (route === "/movie" || route === "/frames")) {
    const asset = state.videos.find((v) => v.file === q.get("file"));
    if (route === "/movie" && asset?.audioOnly && /^take-[a-f0-9-]{36}\.m4a$/.test(asset.file))
      return serveFile(request, response, mediaFile(project, asset), "audio/mp4");
    if (!asset || !/^take-[a-f0-9-]+\.mp4$/.test(asset.file))
      throw new HttpError(404, "Unknown video");
    const file = mediaFile(project, asset);
    const { height, codecs, format } = proxySettings(state);
    const exporting = q.get("render") === "1";
    let source = file;
    if (!exporting && height && q.get("proxy") === String(height)) {
      const base = path.join(proxyRoot(project), asset.file.slice(0, -4));
      source = await proxyFile(file, height, codecs, base, format);
      if (route === "/frames" && format !== "h264" && codecs?.previewDecoder === "cpu")
        source = source.slice(0,-4) + ".mov";
    }
    const wide = q.get("wide") === "1" && state.plugins?.enabled.includes(ids.color);
    if (route === "/frames")
      return serveFrames(
        response,
        source,
        exporting && q.get("preview") === "1"
          ? (codecs?.previewDecoder === "cpu" ? "cpu" : q.get("decoder") ?? "cpu")
          : exporting ? codecs?.exportDecoder ?? q.get("decoder") ?? undefined : codecs?.previewDecoder,
        Number(q.get("start")),
        codecs,
        wide ? asset.colorMatrix ?? "auto" : undefined,
        exporting && q.get("preview") === "1" && q.get("format") === "I420",
        exporting && wide && q.get("delta") === "1",
      );
    return serveFile(request, response, source, "video/mp4");
  }
  if (method === "PUT" && route === "/studio") {
    const body = await readJson(request);
    if (state.revision !== body.revision)
      throw new HttpError(409, "Project changed. Refresh and retry.");
    const script = await validateEdit(state, body.script);
    await saveScript(project, script);
    return sendJson(response, 200, await studio(project));
  }
  if (method === "POST" && route === "/render") {
    const body = await readJson(request);
    const port = request.socket.localPort!;
    return sendJson(response, 202, startRender(state, port, body.draft === true));
  }
  const locale = localeParam(q.get("locale"));
  const track = state.tracks[locale];
  if (!track) throw new HttpError(404, "Video language not found in this project.");
  if (method === "POST" && route === "/align-original") {
    const body = await readJson(request);
    if (state.revision !== body.revision)
      throw new HttpError(409, "Project changed. Refresh and retry.");
    const clip = track.clips.find((c) => c.id === body.line);
    if (
      clip?.link?.kind !== "original" ||
      typeof body.start !== "number" ||
      !Number.isFinite(body.start) ||
      body.start < 0
    )
      throw new HttpError(400, "Invalid caption alignment");
    const draft = structuredClone(cutFor(state.script, locale));
    moveSound(draft, track, clip.link, body.start - clip.captionStart);
    await saveScript(project, validateScript(project, commitCut(state.script, draft, locale, false)));
    return sendJson(response, 200, await studio(project));
  }
  if (method === "GET" && route === "/captions") {
    const format = q.get("format") === "vtt" ? "vtt" : "srt";
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.setHeader(
      "Content-Disposition",
      'attachment; filename="' + project + "." + locale + "." + format + '"',
    );
    return response.end(subtitles(track.cues, format));
  }
  if (method === "GET" && route === "/stem") {
    const lane = Number(q.get("lane"));
    if (!Number.isInteger(lane) || lane < 0 || (lane !== VOICE_LANE && lane >= track.audioCount))
      throw new HttpError(400, "Invalid track");
    const file = await stem(path.join(mediaRoot(project), localeFolder(locale)), dryTrack(state, locale, lane), lane, resolveMedia(state));
    if (!file) throw new HttpError(404, "No active audio");
    response.setHeader(
      "Content-Location",
      ROUTE + "/stem?" + new URLSearchParams({ project, locale, file: path.basename(file) }),
    );
    return serveFile(request, response, file, "application/octet-stream");
  }
  if (method === "GET" && route === "/mix") {
    requirePlugins(state.plugins?.missing.filter(id => id === ids.audio) ?? []);
    const file = await mix(state, locale);
    if (!file) throw new HttpError(404, "No active voice");
    // Byte ranges keep the preview audio seekable, so playback can start anywhere.
    return serveFile(request, response, file, "audio/wav");
  }
  if (method === "POST" && route === "/recognize") {
    if (isTrackLocked(state.script.trackLocks, "caption")) throw new HttpError(423, "The caption track is locked.");
    if (q.has("original")) {
      const audio = track.originals.find((a) => a.id === q.get("original"));
      if (!audio || !state.videos.some((v) => v.file === audio.source && v.audio))
        throw new HttpError(404, "Unknown original audio");
      if (isTrackLocked(state.script.trackLocks, "audio", audio.lane))
        throw new HttpError(423, "The audio track is locked.");
      const parts = await recognize(
        resolveMedia(state)(audio.source),
        locale,
        audio.stream,
      ).catch(() => {
        throw new HttpError(422, "No recognized speech");
      });
      const seconds = (s: number) =>
        audio.start + (Math.max(audio.in, Math.min(audio.out, s)) - audio.in) / audio.speed;
      const cues = parts
        .map((p) => ({ start: seconds(p.start), end: seconds(p.end), text: p.text }))
        .filter((p) => p.end - p.start >= 0.01);
      if (!cues.length) throw new HttpError(422, "No recognized speech");
      return sendJson(response, 200, cues);
    }
    const preview = q.get("preview");
    if (preview !== null && preview !== "true" && preview !== "false")
      throw new HttpError(400, "Invalid transcription preview option");
    const review = await transcribeTake(state, locale, lineParam(q.get("line")), q.get("revision"), preview === "true");
    if (review) return sendJson(response, 200, review);
    return sendJson(response, 200, await studio(project));
  }
  throw new HttpError(404, "Unknown narration endpoint.");
}

async function transcribeTake(state: Awaited<ReturnType<typeof studio>>, locale: string, lineId: string, revision: string | null, preview = false) {
  const project = state.script.project;
  const track = state.tracks[locale];
  if (!track) throw new HttpError(404, "Unknown language");
  if (isTrackLocked(state.script.trackLocks, "caption")) throw new HttpError(423, "The caption track is locked.");
  const line = state.script.lines.find((item) => item.id === lineId);
  const manifest = await loadManifest(project, locale);
  const take = manifest.lines[lineId]?.takes.find((t) => t.active);
  if (!take || !line) throw new HttpError(404, "Select a recording first.");
  if (isTrackLocked(state.script.trackLocks, "audio", track.clips.find((clip) => clip.id === lineId)?.lane))
    throw new HttpError(423, "The audio track is locked.");
  if (revision !== state.revision)
    throw new HttpError(409, "Refresh before transcription.");
  try {
    take.transcript = await recognize(await audioPath(project, locale, take), locale);
  } catch (e) {
    console.error(e);
    throw new HttpError(
      422,
      "No recognized speech. Check the Windows " + locale + " speech pack and audio input.",
    );
  }
  const candidate = take.transcript.map(s => s.text).join("\n");
  if ((await studio(project)).revision !== revision)
    throw new HttpError(409, "The project changed during transcription. Refresh and retry.");
  if (preview) {
    const original = line.text[locale] ?? "";
    return { project, revision, locale, line: lineId, original, candidate, takeId: take.id,
      comparison: compareTranscript(original, candidate, locale) };
  }
  const split =
    project === "footage" &&
    lineId === "source" &&
    state.script.lines.length === 1 &&
    !Object.values(line.text).some(Boolean) &&
    !line.timing &&
    !take.offset &&
    !take.trimStart &&
    !Object.entries(state.takes).some(([l, takes]) => l !== locale && takes.source?.takes.length);
  take.scriptText = candidate;
  setCaptionText(line, locale, take.scriptText, captionSource(state.script));
  if (split) await splitFootage(state.script, manifest, take);
  await saveScript(project, state.script, manifest);
}

async function handle(
  url: URL,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const revision = url.searchParams.get("revision");
  if (revision && request.method === "POST") {
    const project = projectParam(url.searchParams.get("project"));
    if (revision !== (await studio(project)).revision)
      throw new HttpError(409, "Stale revision");
  }
  if (url.pathname === ROUTE + "/manifest" && request.method === "GET") {
    return handleManifest(url, response);
  }
  if (url.pathname === ROUTE + "/audio" && (request.method === "GET" || request.method === "HEAD")) {
    return handleAudio(url, request, response);
  }
  if (url.pathname === ROUTE + "/take" && request.method === "POST") {
    return sendJson(response, 201, await uploadTake(url, request));
  }
  if (url.pathname === ROUTE + "/take" && request.method === "PATCH") {
    return sendJson(response, 200, await patchTake(await readJson(request)));
  }
  if (url.pathname === ROUTE + "/take" && request.method === "DELETE") {
    return handleDelete(url, response);
  }
  await studioRoute(url, request, response);
}

export function narrationPlugin(): Plugin {
  return {
    name: "scenotion:narration",
    configureServer(server) {
      server.httpServer?.once("close", watchProjectCaches());
      server.httpServer?.once("close", () => { void import("./nativeRenderer.ts").then(m => m.closeNativeRenderers()); });
      let writes = Promise.resolve();
      server.middlewares.use((request, response, next) => {
        if (!request.url?.startsWith(ROUTE)) return next();
        const url = new URL(request.url, "http://localhost");
        const origin = request.headers.origin;
        if (
          !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
            request.socket.remoteAddress ?? "",
          ) ||
          (origin && origin !== "http://" + request.headers.host) ||
          !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(request.headers.host ?? "")
        ) {
          return sendJson(response, 403, { error: "Local requests only" });
        }
        const run = () =>
          handle(url, request, response).catch((error) => sendError(response, error));
        // A timeline review holds the project write queue while the browser posts its frames.
        // Frame transport has its own session token and never edits project state.
        if (request.method === "GET" || url.pathname === ROUTE + "/frame" || url.pathname === ROUTE + "/native-frame" || url.pathname === ROUTE + "/mix-levels" ||
            url.pathname === ROUTE + "/chunk" || url.pathname === ROUTE + "/folder") void run();
        else writes = writes.then(run, run);
      });
    },
  };
}
