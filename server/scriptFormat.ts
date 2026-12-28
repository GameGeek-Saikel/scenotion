import { VOICE_LANE } from "../src/narration/lanes.ts";
import { cutFor } from "../src/narration/languageCuts.ts";
import { HttpError } from "./files.ts";
import { channelSchema, advancedSettings } from "./audioSettings.ts";
import { z } from "zod";
import { videoLanguages, captionFonts, isSafeId, translationStates, type NarrationScript } from "../src/narration/model.ts";
import { videoLanguageSchema } from "./videoLanguage.ts";
import { coversSchema } from "./coverSchema.ts";
import { gradeSchema, recentLutsSchema, stillsSchema } from "./gradeSchema.ts";
import { maxStoryImages, scriptFields, shotFields, storyImageId } from "../src/narration/storyboard.ts";
import { motionFields } from "../src/narration/motionFields.ts";
import { motionScenesSchema } from "../src/motion/schema.ts";
import { motionPrefix, projectMotion } from "../src/motion/project.ts";
import { allArt } from "../src/narration/cover.ts";
import { cutKey, liveJunctions } from "../src/narration/transitions.ts";
import { backends, hardwareId } from "../src/narration/encoding.ts";
import { videoFormats } from "../src/narration/codecs.ts";
import { fits, filters, retimes } from "../src/narration/projectSettings.ts";
import { trackParameters, type TrackParameter } from "../src/narration/videoTracks.ts";
import {
  clipDuration,
  titleSource,
  arrange,
  minSpeed,
  maxSpeed,
  minStoredLength,
  parameters,
  limits,
} from "../src/narration/video.ts";

const localized = <T extends z.ZodType>(value: T) => z.record(videoLanguageSchema, value);
const clipId = z.string().refine(isSafeId);
const storyText = z.string().max(50000).optional();
const storyAudio = z.string().regex(/^take-[a-f0-9-]{36}\.(mp4|m4a)$/).optional();
export const storyImages = z.array(z.strictObject({
  file: z.string().regex(storyImageId), name: z.string().trim().min(1).max(255),
})).max(maxStoryImages).refine(images => new Set(images.map(i => i.file)).size === images.length,
  "Use unique storyboard images");
const seconds = z.number().min(0).max(86400);
const storyboard = z.strictObject({
  markers: z.strictObject({ outline: seconds, draft: seconds, music: seconds }).partial().optional(),
  outline: storyText,
  draft: z.string().max(200000).optional(),
  music: storyText,
  soundtrack: storyAudio,
  shots: z.array(z.strictObject({
    id: clipId, duration: seconds.min(0.04), marker: z.union([seconds, z.literal("auto")]).optional(),
    scene: z.string().max(120).optional(),
    visual: storyText, dialogue: storyText, sound: storyText,
    picture: z.string().regex(/^take-[a-f0-9-]{36}\.mp4$/).optional(),
    images: storyImages.optional(),
    audio: storyAudio,
  })).max(2000),
}).refine(board => new Set(board.shots.map(s => s.id)).size === board.shots.length,
  "Use unique shot IDs").refine(board => board.shots.reduce((sum, shot) => sum + shot.duration, 0) <= 86400,
  "Storyboard exceeds 24 hours");
const dictionary = z.record(z.string().min(1).max(160).refine(key => !(key in Object.prototype)), z.string().max(8192));
const region = z.strictObject({
  coverTexts: dictionary.optional(),
  coverImages: z.record(z.string().refine(key => !(key in Object.prototype)), z.string().regex(storyImageId)).optional(),
  scenes: dictionary.optional(),
  pictures: z.record(clipId, z.string().regex(/^take-[a-f0-9-]{36}\.mp4$/)).optional(),
  sounds: z.record(clipId, z.string().regex(/^take-[a-f0-9-]{36}\.(mp4|m4a)$/)).optional(),
  titles: z.record(clipId, z.string().max(80)).optional(),
  variables: z.record(clipId, dictionary).optional(),
});
const scene = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((name) => !(name in Object.prototype));
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const captionStyle = z
  .strictObject({
    font: z.enum(captionFonts),
    size: z.number().min(10).max(180),
    color,
    outline: z.number().min(0).max(20),
    outlineColor: color,
    background: color,
    backgroundOpacity: z.number().min(0).max(100),
    bottom: z.number().min(0).max(80),
  })
  .partial();
const parameter = z.enum(parameters);
const curve = z
  .array(
    z.strictObject({
      time: seconds,
      value: z.number(),
      ease: z.enum(["linear", "smooth", "hold"]),
    }),
  )
  .max(5000);
const lane = z.number().int().min(0).max(1999);
const track = z.strictObject({ name: z.string().max(80).optional(), disabled: z.boolean().optional() });
export const videoTransformSchema = z.strictObject(Object.fromEntries(trackParameters.map(key => {
  const [min, max] = limits(key);
  return [key, z.number().min(min).max(max)];
})) as Record<TrackParameter, z.ZodNumber>).partial();
const videoTrack = track.extend({ transform: videoTransformSchema.optional() });
const interval = z.strictObject({
  lane: lane.optional(),
  id: z.string().refine(isSafeId),
  source: z
    .string()
      .regex(/^(?:take-[a-f0-9-]{36}\.mp4|project\/[a-z0-9][a-z0-9_-]{0,95}|[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+\/[A-Za-z0-9_-]{1,96}|(?:local\/)?[A-Za-z0-9_\u4e00-\u9fff-]{1,96})$/),
  in: seconds,
  out: seconds,
  speed: z.number().min(minSpeed).max(maxSpeed),
});
const videoClip = interval.extend({
  grade: gradeSchema.optional(),
  graphic: z.strictObject({
    text: localized(z.string().trim().min(1).max(80)),
    position: z.enum(["left", "center", "right"]),
  }).optional(),
  dynamicZoom: z
    .strictObject({
      from: z.number().min(10).max(500),
      to: z.number().min(10).max(500),
      start: seconds,
      end: seconds,
    })
    .refine((zoom) => zoom.end > zoom.start)
    .optional(),
  variables: z
    .record(
      z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/),
      z.union([z.string().max(240), z.number()]),
    )
    .optional(),
  gap: seconds.optional(),
  transform: z.partialRecord(parameter, z.number()).optional(),
  keys: z.partialRecord(parameter, curve).optional(),
});
const original = interval.extend({
  videoId: z.string().refine(isSafeId).optional(),
  start: seconds,
  role: z.enum(["music", "sfx", "original"]).optional(),
  stream: z.number().int().min(0).max(255).optional(),
  muted: z.boolean().optional(),
  gainDb: z.number().min(-60).max(24).optional(),
  source: z.string().regex(/^take-[a-f0-9-]{36}\.(mp4|m4a)$/),
});
const audioTrack = track.extend({
  mix: channelSchema.optional(),
  channels: z.union([z.literal(1), z.literal(2)]).optional(),
});
const dimension = z.number().int().min(64).max(8192).multipleOf(2);
const device = z.union([
  z.enum(["cpu", "hardware"]),
  z.string().regex(/^GPU-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i),
]);
const playbackDevice = z.union([device, z.literal("browser")]);
const rate = z.number().min(1).max(120);
export const transitionSpec = z.strictObject({
  preset: z.string().max(197).regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+\/[A-Za-z0-9_-]{1,96}$/),
  duration: z.number().min(0.01).max(60),
  ease: z.enum(["linear", "smooth", "in", "out"]).optional(),
  params: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/).refine(k => !(k in Object.prototype)),
    z.number()).refine(v => Object.keys(v).length <= 64).optional(),
});
const transition = z.strictObject({
  kind: z.enum(["video", "audio", "voice"]), left: clipId, right: clipId,
  shared: transitionSpec.optional(), locales: localized(transitionSpec.nullable()).optional(),
}).refine(t => !!t.shared || Object.values(t.locales ?? {}).some(Boolean), "Empty transition");
export const schema = z.strictObject({
  mediaLocales: z.record(z.string().min(1).max(200).refine(key => !(key in Object.prototype)),
    z.union([videoLanguageSchema, z.literal("*")])).optional(),
  languageCuts: localized(z.strictObject({
    video: z.array(videoClip).max(2000).optional(),
    originals: z.array(original).max(2000).optional(),
    transitions: z.array(transition).max(6000).optional(),
  })).optional(),
  clipGroups: z.array(z.array(z.string().regex(/^(video|original):[a-z0-9][a-z0-9_-]{0,95}$/)).min(2).max(4000))
    .max(2000).refine(groups => new Set(groups.flat()).size === groups.flat().length).optional(),
  motionScenes: motionScenesSchema.optional(),
  transitions: z.array(transition).max(6000).optional(),
  covers: coversSchema.optional(),
  storyboard: storyboard.optional(),
  trackLocks: z
    .strictObject({
      video: z.array(z.number().int().min(0).max(1999)).max(2000).optional(),
      audio: z.array(z.number().int().min(0).max(VOICE_LANE)).max(VOICE_LANE + 1).optional(),
      caption: z.boolean().optional(),
      overlay: z.boolean().optional(),
    })
    .optional(),
  settings: z
    .strictObject({
      ...advancedSettings,
      uiMessages: localized(dictionary).refine(messages => !Object.hasOwn(messages, "zh-CN")).optional(),
      regions: localized(region).optional(),
      codecs: z
        .strictObject({
          importDecoder: device.optional(),
          importEncoder: device.optional(),
          proxyDecoder: device.optional(),
          proxyEncoder: device.optional(),
          previewDecoder: playbackDevice.optional(),
          exportDecoder: playbackDevice.optional(),
          gpus: z.array(z.string().regex(hardwareId)).max(64).optional(),
          exportEncoder: z.union([z.enum(backends), z.string().regex(hardwareId)]).optional(),
          format: z.enum(videoFormats).optional(),
        })
        .optional(),
      languages: z
        .array(videoLanguageSchema)
        .min(1)
        .refine((l) => new Set(l).size === l.length)
        .optional(),
      sourceLanguage: videoLanguageSchema.optional(),
      workflows: localized(z.enum(["script", "voice", "picture"])).optional(),
      width: dimension,
      height: dimension,
      fps: rate,
      exportFps: rate,
      fit: z.enum(fits),
      filter: z.enum(filters),
      retime: z.enum(retimes),
      background: color,
      guides: z.boolean(),
      grid: z.boolean(),
      quality: z.union([z.literal(1), z.literal(0.5), z.literal(0.25)]),
      sampleRate: z.union([z.literal(44100), z.literal(48000), z.literal(96000)]),
      channels: z.union([z.literal(1), z.literal(2)]),
    })
    .optional(),
  markers: z
    .array(
      z.union([
        seconds,
        z.strictObject({
          time: seconds,
          duration: seconds.refine((value) => value > 0).optional(),
          name: z.string().max(120).optional(),
          notes: z.string().max(4000).optional(),
          keywords: z.array(z.string().max(80)).max(40).optional(),
          color: color.optional(),
        }),
      ]),
    )
    .max(5000)
    .optional(),
  version: z.literal(1),
  project: z.string().refine(isSafeId),
  workflow: z.enum(["script", "voice", "picture"]).optional(),
  audioTracks: z.array(audioTrack).max(2000).optional(),
  voiceTrack: audioTrack.optional(),
  master: channelSchema.optional(),
  videoMaster: videoTransformSchema.optional(),
  timelineGrade: gradeSchema.optional(),
  gradeStills: stillsSchema.optional(),
  recentLuts: recentLutsSchema.optional(),
  videoTracks: z.array(videoTrack).max(2000).optional(),
  captions: localized(z.boolean()).optional(),
  narration: localized(z.boolean()).optional(),
  overlaysVisible: localized(z.boolean()).optional(),
  captionTrackVisible: localized(z.boolean()).optional(),
  overlayTrackVisible: localized(z.boolean()).optional(),
  video: z.array(videoClip).max(2000).optional(),
  implicitScenes: z.boolean().optional(),
  originals: z.array(original).max(2000).optional(),
  overlays: localized(
    z
      .array(
        z.strictObject({
          id: z.string().refine(isSafeId),
          lane: lane.optional(),
          text: z.string().trim().min(1).max(80),
          start: seconds,
          end: seconds,
          position: z.enum(["left", "center", "right"]),
        }),
      )
      .max(2000),
  ).optional(),
  scenes: z.record(scene, z.enum(["fixed", "speech"])).optional(),
  lines: z
    .array(
      z.strictObject({
        id: z.string().refine(isSafeId),
        scene,
        audioLane: lane.optional(),
        style: captionStyle.optional(),
        styles: localized(captionStyle).optional(),
        start: seconds,
        end: seconds,
        text: localized(z.string().max(50000)),
        translationStatus: localized(z.enum(translationStates)).optional(),
        removedCaption: localized(z.boolean()).optional(),
        removedTake: localized(z.string().refine(isSafeId)).optional(),
        workflow: z.enum(["script", "voice", "picture"]).optional(),
        binding: localized(
          z.discriminatedUnion("kind", [
            z
              .strictObject({ kind: z.literal("free"), start: seconds, end: seconds })
              .refine((v) => v.end - v.start >= 0.009999),
            z.strictObject({ kind: z.literal("voice"), id: z.string().refine(isSafeId) }),
            z.strictObject({
              kind: z.literal("original"),
              id: z.string().refine(isSafeId),
              range: z
                .strictObject({ in: seconds, out: seconds })
                .refine((v) => v.out > v.in)
                .optional(),
            }),
          ]),
        ).optional(),
        timing: localized(
          z.strictObject({
            offset: z.number().min(-86400).max(86400),
            scale: z.number().min(0.25).max(4),
            duration: seconds.min(0.01).optional(),
            audioLane: lane.optional(),
          }),
        ).optional(),
      }),
    )
    .max(2000),
});

// Legacy labels were timed independently per language. Pair by ID, then place
// one ordinary video clip per ID without disturbing any existing pictures.
function migrateTitles(script: z.infer<typeof schema>): NarrationScript {
  const { overlays, overlaysVisible, overlayTrackVisible } = script;
  const locked = script.trackLocks?.overlay;
  delete script.overlays;
  delete script.overlaysVisible;
  delete script.overlayTrackVisible;
  if (script.trackLocks) delete script.trackLocks.overlay;
  if (!overlays) return script;
  type Label = (typeof overlays)[string][number];
  const groups = new Map<string, { label: Label; text: Record<string, string>; language: string }>();
  const languages = Object.keys(overlays).sort((a, b) => rank(a) - rank(b));
  function rank(lang: string) {
    return lang === "zh-CN" ? 0 : lang.split("-")[0] === "zh" ? 1 : 2;
  }
  for (const language of languages) {
    for (const label of overlays[language]) {
      const group = groups.get(label.id) ?? { label, text: {} as Record<string, string>, language };
      group.text[language] = label.text;
      groups.set(label.id, group);
    }
  }
  if (!groups.size) return script;
  if (!script.video) script.implicitScenes = true;
  const video = script.video ??= [];
  const ids = new Set([...video, ...(script.originals ?? [])].map(c => c.id));
  const occupied = new Map<number, number>();
  for (const { clip, end } of arrange(video)) occupied.set(clip.lane ?? 0, end);
  if (script.implicitScenes) occupied.set(0, Infinity);
  const top = Math.max(0, (script.videoTracks?.length ?? 1) - 1, ...occupied.keys());
  const rows = new Map<number, boolean>();
  for (const { label, text, language } of [...groups.values()].sort((a, b) => a.label.start - b.label.start)) {
    const hidden = overlaysVisible?.[language] === false || overlayTrackVisible?.[language] === false;
    let lane = label.lane ?? top;
    while ((occupied.get(lane) ?? 0) > label.start + 1e-6 ||
      (rows.has(lane) ? rows.get(lane) !== hidden : occupied.has(lane))) lane++;
    if (lane >= 2000 || video.length >= 2000) throw new HttpError(400, "Too many clips or tracks");
    let id = label.id;
    for (let n = 1; ids.has(id) || (script.implicitScenes && /^(legacy|scene-\d+)$/.test(id)); n++)
      id = "title-" + n + "-" + label.id.slice(0, 75);
    ids.add(id);
    video.push({
      id, source: titleSource, lane, in: 0, out: label.end - label.start, speed: 1,
      gap: Math.max(0, label.start - (occupied.get(lane) ?? 0)),
      graphic: { text, position: label.position },
    });
    rows.set(lane, hidden);
    occupied.set(lane, label.end);
  }
  for (const [lane, hidden] of rows) {
    if (hidden) {
      const tracks = script.videoTracks ??= [];
      while (tracks.length <= lane) tracks.push({});
      tracks[lane].disabled = true;
    }
    if (locked) {
      const lanes = (script.trackLocks ??= {}).video ??= [];
      if (!lanes.includes(lane)) lanes.push(lane);
    }
  }
  return script;
}

const legacyStoryText = localized(storyText.unwrap());
const legacyDraft = localized(storyboard.shape.draft.unwrap());
const legacyScene = localized(storyboard.shape.shots.element.shape.scene.unwrap());

// Only stored projects can contain the old language maps. New writes and MCP
// contracts use plain strings. Leave the input intact for the upgrade backup.
export function migrateStoryboard(value: unknown) {
  const script = value as NarrationScript | null;
  const board = script?.storyboard;
  if (!board || !Array.isArray(board.shots)) return value;
  const source = script.settings?.sourceLanguage ?? videoLanguages(script.settings)[0];
  let changed = false;
  function shared(entry: object, keys: readonly string[]) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
    let copy: Record<string, unknown> | undefined;
    for (const key of keys) {
      const text = (entry as Record<string, unknown>)[key];
      if (!text || typeof text !== "object") continue;
      const field = key === "scene" ? legacyScene : key === "draft" ? legacyDraft : legacyStoryText;
      const old = field.safeParse(text);
      if (!old.success) continue;
      const primary = old.data[source];
      copy ??= { ...entry };
      copy[key] = typeof primary === "string" && primary.trim()
        ? primary : Object.values(old.data).find(item => item.trim()) ?? "";
      changed = true;
    }
    return copy ?? entry;
  }
  const fields = shared(board, scriptFields);
  const shots = board.shots.map(shot => shared(shot, shotFields));
  return changed ? { ...script, storyboard: { ...fields, shots } } : value;
}

export function validateScript(project: string, value: unknown): NarrationScript {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new HttpError(400, issue.path.join(".") + " " + issue.message);
  }
  const script = result.data;
  const { sourceLanguage } = script.settings ?? {};
  if (sourceLanguage && !videoLanguages(script.settings).includes(sourceLanguage))
    throw new HttpError(400, "Source language must be included in video languages");
  if ((script.settings?.minChars ?? 1) > (script.settings?.maxChars ?? 120))
    throw new HttpError(400, "Invalid subtitle limits");
  if (project !== script.project) throw new HttpError(400, "Project mismatch");
  if (script.implicitScenes && (!script.video || script.video.some(c => !c.graphic || !c.lane)))
    throw new HttpError(400, "Invalid implicit scene sequence");
  function checkMotion(source: string, variables?: Record<string, string | number>, end = 0) {
    const scene = projectMotion(source, script);
    if (source.startsWith(motionPrefix) && (!scene || end > scene.duration + 1e-6))
      throw new HttpError(400, "Missing project motion or out of range: " + source);
    const fields = motionFields(source, script);
    for (const [key, value] of Object.entries(variables ?? {})) {
      const field = fields && Object.hasOwn(fields, key) ? fields[key] : undefined;
      if (
        !field ||
        (field.type === "number"
          ? typeof value !== "number" || value < field.min || value > field.max
          : typeof value !== "string" || value.length > (field.maxLength ?? 48) ||
            (field.type === "color" && !color.safeParse(value).success))
      ) {
        throw new HttpError(400, "Invalid motion variable: " + key);
      }
    }
    return fields;
  }
  for (const cover of Object.values(script.covers ?? {})) for (const art of allArt(cover)) {
    for (const l of art.layers) if (l.kind === "motion" && l.code?.startsWith(motionPrefix))
      checkMotion(l.code, l.variables);
  }
  const cuts = [script, ...Object.values(script.languageCuts ?? {})];
  for (const cut of cuts) {
    const videoIds = new Set<string>();
    const pictures = new Set(cut.video?.map(c => c.id));
    for (const sound of cut.originals ?? []) {
      if (sound.videoId && !pictures.has(sound.videoId))
        throw new HttpError(400, "Unknown linked video: " + sound.videoId);
    }
    for (const clip of [...(cut.video ?? []), ...(cut.originals ?? [])]) {
      if (videoIds.has(clip.id) || clipDuration(clip) < minStoredLength - 1e-6)
        throw new HttpError(400, "Invalid video clip: " + clip.id);
      videoIds.add(clip.id);
    }
  }
  for (const cut of cuts) for (const clip of cut.video ?? []) {
    if ((clip.source === titleSource) !== !!clip.graphic)
      throw new HttpError(400, "Invalid motion asset: " + clip.id);
    const fields = checkMotion(clip.source, clip.variables, clip.out);
    for (const region of Object.values(script.settings?.regions ?? {})) {
      if (region.pictures?.[clip.id] && !clip.source.endsWith(".mp4"))
        throw new HttpError(400, "A regional video must replace a movie clip");
      for (const key of Object.keys(region.variables?.[clip.id] ?? {}))
        if (fields?.[key]?.type !== "text") throw new HttpError(400, "Invalid translated variable: " + key);
    }
    for (const key of parameters) {
      const [min, max] = limits(key);
      const value = clip.transform?.[key];
      const keys = clip.keys?.[key] ?? [];
      if (
        (value !== undefined && (value < min || value > max)) ||
        keys.some((k, i) => k.value < min || k.value > max || (i > 0 && k.time <= keys[i - 1].time))
      ) {
        throw new HttpError(400, "Invalid transform or keyframe order: " + key);
      }
    }
  }
  for (const items of Object.values(script.overlays ?? {})) {
    const ids = new Set<string>();
    const previous = new Map<number, number>();
    for (const item of items ?? []) {
      const lane = item.lane ?? -1;
      if (ids.has(item.id) || item.start < (previous.get(lane) ?? 0) - 1e-6 ||
          item.end - item.start < minStoredLength - 1e-6) {
        throw new HttpError(400, "Invalid or overlapping overlay: " + item.id);
      }
      ids.add(item.id);
      previous.set(lane, item.end);
    }
  }
  let end = 0;
  const seen = new Set<string>();
  for (const line of script.lines) {
    if (seen.has(line.id) || line.start < end - 1e-6 || line.end - line.start < 0.01) {
      throw new HttpError(400, "Use unique IDs and ordered, non-overlapping intervals: " + line.id);
    }
    seen.add(line.id);
    end = line.end;
  }
  const migrated = migrateTitles(script);
  for (const view of [migrated, ...Object.keys(migrated.languageCuts ?? {}).map(tag => cutFor(migrated, tag))]) {
    if (!view.transitions?.length) continue;
    const valid = liveJunctions(view);
    const keys = new Set<string>();
    for (const point of view.transitions) {
      if (!valid(point) || keys.has(cutKey(point)))
        throw new HttpError(400, "Expected a unique cut between adjacent clips · " + cutKey(point));
      keys.add(cutKey(point));
    }
  }
  return migrated;
}
