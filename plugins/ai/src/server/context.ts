import { preflight } from "./preflight.ts";
import { picturePlan, planning } from "./plan.ts";
import { capabilities } from "./capabilities.ts";
import { motionPresets } from "./presets.ts";
import { z } from "zod";
import { markerTime, videoLanguages } from "../../../../src/narration/model.ts";
import { storyMarkers, storySpans } from "../../../../src/narration/storyboard.ts";
import { clipDuration, defaults, limits, parameters, transformAt, zoomFactor } from "../../../../src/narration/video.ts";
import { trackParameters } from "../../../../src/narration/videoTracks.ts";
import { sourceTime, type Studio } from "../../../../src/narration/timeline.ts";
import { motionFields } from "../../../../src/narration/motionFields.ts";
import { motionSchema, nativeMotionSchema } from "../../../../src/motion/schema.ts";
import { projectMotion, motionRequirements, motionPrefix } from "../../../../src/motion/project.ts";
import { ids, motionOwner, provider, type Plan, type Plugin } from "../../../../src/plugins/catalog.ts";
import { schema } from "../../../../server/scriptFormat.ts";
import { cutKey, transitionCuts } from "../../../../src/narration/transitions.ts";
import { deliverySchema } from "../../../../server/delivery.ts";
import { HttpError, motionSources } from "../../../../server/storage.ts";
import { videoLanguageSchema as locale } from "../../../../server/videoLanguage.ts";
import { seconds, videoTransformEdit } from "./edit.ts";
import { coverFor, coverSelection, coverShortEdge, followsSource, localizedArt, coverPresets } from "../../../../src/narration/cover.ts";
import { coverEncoders } from "../../../../src/narration/coverEncoding.ts";
import { basicFormats, imageFormats } from "../../../../src/plugins/media.ts";

export const page = {
  offset: z.number().int().nonnegative().default(0),
  budget: z.number().int().min(512).max(64000).optional(),
};
export function paginate(value: unknown, offset: number, budget: number) {
  const json = JSON.stringify(value);
  if (!offset && json.length <= budget) return { data: value };
  const next = offset + Math.floor(budget);
  return { encoding: "json-fragment", offset, total: json.length, next: next < json.length ? next : null, fragment: json.slice(offset, next) };
}
export const context = {
  section: z.enum(["overview", "preflight", "assets", "timeline", "lines", "takes", "cues", "audio", "video", "videoTracks",
    "plugins", "motionPresets", "motions", "settings", "markers", "warnings", "delivery", "script", "storyboard", "cover", "transitions"]).default("overview"),
  locale: locale.optional(), start: seconds.default(0), end: seconds.optional(), id: z.string().max(256).optional(), ...page,
};
const query = z.object(context);

// Schemas are static. A client may request dozens of pages of the same contract.
const contractsBySection = new Map<string, object>();
export function contract(section: string) {
  const cached = contractsBySection.get(section);
  if (cached) return cached;
  const fields = schema.shape;
  const contracts: Record<string, z.ZodType> = {
    motion: motionSchema,
    native_motion: nativeMotionSchema,
    videoTracks: videoTransformEdit,
    transitions: fields.transitions.unwrap().element,
    cover: fields.covers.unwrap().valueType,
    script: schema, storyboard: fields.storyboard.unwrap(), video: fields.video.unwrap().element, audio: fields.originals.unwrap().element,
    lines: fields.lines.element, settings: fields.settings.unwrap(), mix: fields.master.unwrap(),
    delivery: deliverySchema, markers: fields.markers.unwrap().element,
  };
  const result = z.toJSONSchema(contracts[section], { io: "input", target: "draft-7" });
  contractsBySection.set(section, result);
  return result;
}

export async function describe(state: Studio, args: z.infer<typeof query>, plan: Plan, mode: string, plugins: Plugin[] = plan.active) {
  const { script, revision } = state;
  const langs = videoLanguages(script.settings);
  const source = script.settings?.sourceLanguage ?? langs[0];
  const language = args.locale ?? source;
  const track = state.tracks[language];
  if (!track) throw new HttpError(400, "Unknown locale");
  const { start, end = Infinity, id } = args;
  if (end <= start) throw new HttpError(400, "End must follow start");
  const matches = (key: string) => !id || key === id;
  const overlaps = (a: number, b: number) => a < end && b > start;
  const lines = track.clips.filter(c => matches(c.id) && (overlaps(c.captionStart, c.captionEnd) || overlaps(c.start, c.end)));
  const video = track.video?.filter(v => matches(v.clip.id) && overlaps(v.start, v.end)) ?? [];
  const sounds = track.originals.filter(c => matches(c.id) && overlaps(c.start, c.start + clipDuration(c)));
  const boardEnabled = plan.active.some(p => p.id === ids.storyboard);
  const hasPresets = plan.active.some(p => p.id === ids.code || p.id === ids.three);
  const advice = boardEnabled ? { planning: planning(script.storyboard) } : {};
  const coverEnabled = plan.active.some(p => p.id === ids.cover);
  const effects = plan.active.some(p => p.id === ids.effects);
  const videoTracks = plan.active.some(p => p.id === ids.videoTracks);
  const transitions = track.transitions.filter(t => (matches(t.left) || matches(t.right)) && overlaps(t.start, t.end));
  const references = boardEnabled ? storyMarkers(script.storyboard) : [];
  const markers = [...(script.markers ?? []), ...references].filter(m => typeof m === "number" ? m >= start && m < end :
    m.time < end && (m.time >= start || m.time + (m.duration ?? 0) > start))
    .sort((a, b) => markerTime(a) - markerTime(b));
  const selected = new Set(lines.map(c => c.id));
  async function section() {
    switch (args.section) {
      case "preflight": return { ...preflight(state), ...advice };
      case "plugins": return capabilities(plugins, plan, id);
      case "motionPresets": return motionPresets(plan, id);
      case "overview": {
        const s = script.settings;
        return { name: state.library?.name, languages: langs, source, mode,
          canvas: s && { width: s.width, height: s.height, fps: s.fps, exportFps: s.exportFps, sampleRate: s.sampleRate, channels: s.channels },
          assets: state.videos.length, lines: script.lines.length, locks: script.trackLocks,
          storyboard: boardEnabled ? { shots: script.storyboard?.shots.length ?? 0, markers: references.length } : false,
          ...advice,
          cover: coverEnabled ? { outputs: coverFor(script, language)?.outputs ?? [] } : false,
          transitions: effects ? { active: track.transitions.length } : false,
          tracks: { video: track.videoCount, audio: track.audioCount, pictureEnd: track.pictureEnd, audioEnd: track.audioEnd,
            captions: track.captions, narration: track.narration, implicitScenes: !track.video || track.implicitScenes },
          enabled: state.plugins?.enabled, missing: state.plugins?.missing,
          providers: { mixer: provider(plan, "audio")?.id, videoTracks: videoTracks ? ids.videoTracks : undefined,
            localization: provider(plan, "video")?.id,
            color: provider(plan, "color")?.id, cliff: plan.active.some(p => p.id === ids.cliff) },
          next: [...(boardEnabled ? ["storyboard"] : []), "plugins", ...(hasPresets ? ["motionPresets"] : []),
            "assets", "motions", "timeline", ...(videoTracks ? ["videoTracks"] : []), "warnings", "preflight"] };
      }
      case "assets": return state.videos.filter(v => matches(v.file));
      case "transitions": {
        if (!effects) throw new HttpError(409, "Enable " + ids.effects);
        const entries = new Map(script.transitions?.map(entry => [cutKey(entry), entry]));
        return { presets: plan.active.flatMap(p => p.transitions ?? []), transitions,
          cuts: transitionCuts(track).filter(c => (matches(c.left) || matches(c.right)) && c.cut >= start && c.cut < end)
            .map(c => ({ ...c, settings: entries.get(cutKey(c)) })) };
      }
      case "settings": return script.settings ?? {};
      case "script": return script;
      case "cover": {
        if (!coverEnabled) throw new HttpError(409, "Enable " + ids.cover);
        const design = coverFor(script, language);
        const delivery = coverSelection(script, language, state.delivery?.coverOptions);
        const linked = followsSource(script, language);
        return { source, linked, coverOptionsKey: linked ? source : language, presets: coverPresets,
          shortEdges: coverShortEdge, resolution: delivery?.resolution ?? "1080p",
          formats: plan.active.some(p => p.id === ids.formats) ? imageFormats : basicFormats.imageFormats,
          outputs: design?.outputs ?? [], format: delivery?.format ?? "png", quality: delivery?.quality ?? 92,
          ...(delivery && { encoding: coverEncoders(delivery)[delivery.format] }),
          split: !!design?.split, layouts: design?.outputs.map(size => {
            const art = localizedArt(script, language, size);
            return { ...art, layers: art.layers.filter(l => matches(l.id)) };
          }) ?? [] };
      }
      case "storyboard": {
        if (!boardEnabled) throw new HttpError(409, "Enable " + ids.storyboard);
        const spans = storySpans(script.storyboard);
        return { ...(!id && script.storyboard), ...advice, duration: spans.at(-1)?.end ?? 0,
          shots: spans.filter(s => matches(s.shot.id) && overlaps(s.start, s.end))
            .map(({ shot, index, start, end }) => ({ ...shot, index, start, end })) };
      }
      case "markers": return markers;
      case "lines": return script.lines.filter(l => selected.has(l.id));
      case "takes": return Object.entries(state.takes[language] ?? {}).filter(([key]) => selected.has(key));
      case "cues": return track.cues.filter(c => matches(c.lineId) && overlaps(c.start, c.end));
      case "delivery": return state.delivery ?? {};
      case "audio": return { originals: sounds, voices: lines, tracks: script.audioTracks, voiceTrack: script.voiceTrack, master: script.master };
      case "videoTracks": {
        if (!videoTracks) throw new HttpError(409, "Enable " + ids.videoTracks);
        return {
          shared: true, master: script.videoMaster ?? {},
          tracks: Array.from({ length: track.videoCount }, (_, lane) => ({
            lane, locked: !!script.trackLocks?.video?.includes(lane), ...script.videoTracks?.[lane],
          })),
          parameters: Object.fromEntries(trackParameters.map(p => [p, { default: defaults[p], limits: limits(p) }])),
        };
      }
      case "video": return video.map(item => {
        const { clip } = item;
        const at = Math.max(start, item.start);
        const clock = track.clocks[clip.lane ?? 0] ?? [];
        const time = clip.in + (sourceTime(clock, at) - sourceTime(clock, item.start)) * clip.speed;
        return { ...item, at, sourceSeconds: time, transform: transformAt(clip, time), zoom: zoomFactor(clip, time) };
      });
      case "motions": {
        const active = await motionSources(script.project, script);
        const names = new Set([...active, ...Object.keys(script.motionScenes ?? {}).map(key => motionPrefix + key)]);
        return {
          plugins: [ids.code, ids.three, ids.math].filter(key => plan.active.some(p => p.id === key)),
          schema: "motion", nativeSchema: "native_motion", guide: "motion",
          ...(hasPresets && { presets: "project_context section motionPresets with id for source code and fields" }),
          ...(plan.active.some(p => p.id === ids.three) && { three: "guide(three)" }),
          sources: [...names].filter(matches).map(name => {
            const scene = projectMotion(name, script);
            return { name, plugin: motionOwner(name), fields: motionFields(name, script), ...scene && {
              label: scene.name, kind: "kind" in scene ? "tsx" : "structured", duration: scene.duration, enabled: active.includes(name),
              requires: motionRequirements(scene), references: script.video?.filter(c => c.source === name).map(c => c.id) ?? [],
              ...(id && { scene }),
            } };
          }),
          transform: Object.fromEntries(parameters.map(p => [p, { default: defaults[p], limits: limits(p) }])),
        };
      }
      case "warnings": return { offline: state.videos.filter(a => a.offline).map(a => a.file), missingPlugins: state.plugins?.missing,
        audioTail: Math.max(0, track.audioEnd - track.pictureEnd),
        lines: lines.filter(c => c.warnings.length).map(c => ({ id: c.id, at: c.captionStart, warnings: c.warnings })) };
      case "timeline": return {
        video: video.map(({ clip, start, end, hidden }) => ({ id: clip.id, lane: clip.lane ?? 0, source: clip.source, start, end, hidden })),
        sounds, markers, transitions, picturePlan: picturePlan(script, track).filter(c => selected.has(c.lineId)),
      };
    }
  }
  return { project: script.project, revision, locale: language, section: args.section, value: await section() };
}
