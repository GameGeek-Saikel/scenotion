import { z } from "zod";
import { fileName } from "../../../../server/delivery.ts";
import { videoLanguageSchema as locale } from "../../../../server/videoLanguage.ts";
import { id, operation, seconds } from "./edit.ts";
import { context, page } from "./context.ts";
import { review } from "./media.ts";
import { storyOperation } from "./storyboard.ts";
import { coverOperation } from "./cover.ts";
import { authoring } from "../../../../server/nativeMotion.ts";

const project = { project: id };
const version = { ...project, revision: z.string().regex(/^[a-f0-9]{64}$/) };
const line = { ...version, line: id, locale };
const draft = z.boolean().default(true);
const preview = z.boolean().default(true);
const record = z.record(z.string(), z.unknown());
const filename = fileName.refine(name => !name.includes("%"));
const tool = <T extends z.ZodRawShape>(description: string, shape: T, readOnly = false) =>
  ({ description, schema: z.strictObject(shape), readOnly });

export const tools = {
  guide: tool("Start here. Read one production step, its rules, example and next step.", {
    topic: z.enum(["start", "plugins", "plan", "generate", "edit", "motion", "three", "audio", "localize", "review", "deliver", "recover"]).default("start"),
    ...page,
  }, true),
  list_projects: tool("List available projects and their stable IDs.", {}, true),
  create_project: tool("Create an editable project in the configured library.", { name: fileName, sourceLanguage: locale }),
  project_context: tool("Discover enabled plugins, tools and guides with section plugins. Use motionPresets with id for code and fields, storyboard for shots, preflight for delivery. Filter by locale, id or [start,end) seconds. Use next as offset.", {
    ...project, ...context,
  }, true),
  describe_schema: tool("Inspect an editor JSON Schema. Use the smallest section and page via next.", {
    section: z.enum(["script", "storyboard", "cover", "video", "motion", "native_motion", "videoTracks", "audio", "lines", "mix", "settings", "delivery", "markers", "transitions"]), ...page,
  }, true),
  read_project: tool("Get the complete studio including script, revision, takes, per-language picturePlan and motions. Large.", project, true),
  native_motion: tool("Author Motion Canvas TSX in core. Compile, debug and preview drafts or read/create/update/remove project/ID. See guide(motion) for 2D and guide(three) for scenotion.three.", {
    ...version, ...authoring, dryRun: z.boolean().default(true),
  }),
  edit_cover: tool("Design a localized cover with editable layers and output sizes. Preview by default.", {
    ...version, locale: locale.optional(), edits: z.array(coverOperation).min(1).max(200), preview,
  }),
  edit_storyboard: tool("Plan new videos before editing. Persist timed shots with op add or update, visual action, framing, sound and marker:auto. Drafts and shots are shared across languages. Preview by default.", {
    ...version, edits: z.array(storyOperation).min(1).max(200), preview,
  }),
  edit_timeline: tool("Edit or duplicate clips with linked audio, captions and transitions. Edit reusable 3D and math scenes and track transforms atomically. Preview by default. See guide(edit) and guide(motion).", {
    ...version, locale: locale.optional(), edits: z.array(operation).min(1).max(200), preview,
  }),
  write_script: tool("Replace the complete script. Preserve IDs, locks and unrelated fields. Use preview:true first.", {
    ...version, script: record, preview: z.boolean().default(false),
  }),
  align_caption: tool("Move caption and linked sound together. Duration only affects independent captions.", {
    ...line, start: seconds, duration: seconds.positive().optional(),
  }),
  edit_take: tool("Select, trim, offset, fade or mix a voice take.", {
    ...line, takeId: id, active: z.boolean().optional(), offset: z.number().optional(), trimStart: seconds.optional(),
    trimEnd: seconds.optional(), gainDb: z.number().optional(), fadeIn: seconds.optional(), fadeOut: seconds.optional(),
  }),
  transcribe_take: tool("Compare offline recognition with the caption. Preview word differences and number changes by default.", { ...line, preview }),
  generation_brief: tool("Get timing, canvas, transcript and local inbox for your own image, movie, music, speech or SFX generator.", {
    ...project, locale, kind: z.enum(["image", "cover", "video", "speech", "music", "sfx"]), line: id.optional(), shot: id.optional(),
    start: seconds.optional(), end: seconds.optional(),
  }, true),
  import_media: tool("Import from the inbox. Use storyboard for a reference image, image for a still clip, or line and locale for speech.", {
    ...version, filename, kind: z.enum(["video", "image", "storyboard", "cover", "audio", "speech"]), duration: seconds.positive().max(600).optional(),
    locale: locale.optional(), line: id.optional(),
  }),
  import_recording: tool("Import inbox recording, optionally as a take on a line.", {
    ...version, filename, locale, line: id.optional(),
  }),
  review_media: tool("Inspect saved timeline frames with optional display scopes, compare whole mixes, or review media, takes and exports. Frames use absolute times. Audio needs duration <=60s. Proxy keeps audio. Analysis <=300s.", {
    ...project, ...review,
  }),
  video_translation: tool("Read a CLIFF 1.2 video template. Submit a translated document and revision. Supply values for MF1 or MF2 arguments. Preview by default.", {
    ...project, locale, document: z.string().max(1048576).optional(), revision: version.revision.optional(), preview,
    values: z.record(z.string().min(1).max(160), z.union([z.string().max(8192), z.number(), z.boolean()])).optional(),
  }),
  export_captions: tool("Return subtitle text independently of burn-in.", { ...project, locale, format: z.enum(["srt", "vtt"]) }, true),
  render_bilingual: tool("Render all configured languages, draft by default. Poll render_status.", { ...version, draft }),
  render_video: tool("Render one region or language (* for all). Optional range in seconds. Final encoding overrides follow delivery schema.", {
    ...version, language: z.union([locale, z.literal("*")]), draft, name: fileName.optional(),
    range: z.strictObject({ start: seconds, end: seconds }).optional(), encoding: record.optional(),
  }),
  cancel_render: tool("Stop one waiting or active render at the next safe point, preserving completed files.", {
    ...project, id: z.string().uuid(), attempt: z.string().uuid(),
  }),
  render_status: tool("Poll progress, warnings and output files by job ID. Set preview:true only for the JPEG thumbnail.", { id: z.string().uuid(), preview: z.boolean().optional() }, true),
};
export type Tool = keyof typeof tools;
export type Call = { [K in Tool]: { name: K; args: z.output<typeof tools[K]["schema"]> } }[Tool];

export const descriptors = Object.entries(tools).map(([name, t]) => ({
  name, description: t.description, annotations: { readOnlyHint: t.readOnly, openWorldHint: false },
  inputSchema: z.toJSONSchema(t.schema, { io: "input", target: "draft-7" }),
}));

// Flash clients receive these instructions with each tool, without a separate lookup.
export const instructions: Record<Tool, string> = {
  native_motion: "Use the bare id and revision. Supply scene {kind:'tsx',name,duration,code,requires?,fields?}. Preview/debug at source times before saving. Patch an existing scene with unique literal find/replace pairs. For create/update/remove set dryRun:false to save. Use edit_timeline to place project/ID and review_media for composited frames.",
  edit_cover: "Read project_context section cover. Configure outputs as [{w,h}], main size first. Use split:true for separate layouts and specify size on each layer edit. Use add with value {id,kind,name,x,y,w,h} using center coordinates and pixels. Use kind text with text and fontSize, image with an import_media kind cover file, or html, svg, motion with code and time in seconds. Preview before preview:false. Linked locales can update text or file only. Use link follow:false to detach.",
  guide: "Begin with topic start, then read the topic for your current step. Use recover when an operation fails.",
  list_projects: "Call with {}. Use the project value from the result rather than a display name or folder path.",
  create_project: "Supply name and sourceLanguage, for example en-US. Keep the returned project and revision for the next edit.",
  project_context: "Start with overview. Read storyboard for drafts and shot timing, timeline for actual edits or warnings for issues. Keep filters unchanged when paging. Concatenate fragment strings before parsing and restart if revision changes.",
  describe_schema: "Choose video for a picture, audio for an original sound or lines for a caption. Check required fields, types and ranges before editing.",
  read_project: "Prefer project_context for one section. For full replacement preserve the returned script, including language overrides and track locks.",
  edit_storyboard: "Read project_context section storyboard and use its revision. The script and every shot field including dialogue are shared across languages. Use write for outline, draft or music. Localize finished captions with video_translation. Add a shot with id, duration in seconds, scene, visual, dialogue or sound. Update by id. Move before another ID or omit before to append. Set picture, audio or soundtrack file to a project asset ID. Import reference images with import_media kind storyboard and update the images array of {file,name} pairs. Keep existing pairs when appending. The first is the cover. A shot marker of auto follows shot order. A numeric marker pins a shot or document at that second. Null clears a marker or media reference. Preview the batch before preview:false. Use edit_timeline separately for real clips.",
  edit_timeline: "Use the latest revision. Preview the edits array, check changes and timings, then repeat with preview:false. For reusable 3D or math scenes read guide(motion) and describe_schema(motion). Use op motion, action create/update/remove, id and value, then reference project/ID from video. Use source seconds for in/out and output seconds for move/split. Read videoTracks for shared video transforms. Use op videoTransform with target 0 for V1 or master for the video bus. Supply a partial value or null to reset. For a transition read project_context section transitions. Use op transition with kind, left and right from cuts and value {preset,duration} in seconds. Set scope locale for a language override. Null removes it or cuts hard, inherit restores sharing. See the edit guide for examples.",
  write_script: "Prefer edit_timeline for partial changes. Only use the script field from read_project. After a successful preview, request approval for full replacement if required.",
  align_caption: "Find the line in the selected locale's picturePlan first. Use output seconds and recheck linked audio after moving.",
  edit_take: "Get the takeId from the takes section for that line and locale. Use source seconds for trimStart and trimEnd. Choose active:true to select the recording.",
  transcribe_take: "Review comparison.changes and numbersChanged against the recording. Use edit_timeline to apply reviewed text. Only use preview:false to transcribe again and replace the line.",
  generation_brief: "Choose kind and a storyboard shot ID, line or time range. Generate the file with your own tools and save it in the returned inbox. Complete the suggested import arguments.",
  import_media: "Pass the basename only and the latest revision. Use kind storyboard for a shot image. For video or audio add the returned file ID to video or originals. For speech, provide the target line and locale.",
  import_recording: "Use a basename from the local inbox. Without a line, use the returned file ID in a separate timeline edit.",
  review_media: "For timeline frames supply source {kind:timeline,locale,revision,scopes:true}, output frames and 1–12 times. Use mixes with revision and output analysis to compare languages and locate true peaks. Set source.history to get up to 128 momentary maxima per mix. Use asset with file, render with job and index, mix with locale, or take with locale and line for file review.",
  video_translation: "Request a template without document, fill targets and statuses, then submit document with revision. Verify the preview before setting preview:false.",
  export_captions: "Choose the project locale and srt or vtt. The response is subtitle text. Check line breaks and timing.",
  render_bilingual: "Use draft:true for review, draft:false for delivery. Keep the job id until render_status reports done, cancelled or error.",
  render_video: "Start with draft:true and a short range in seconds. Final delivery requires draft:false. Check describe_schema for encoding options and poll render_status.",
  cancel_render: "Use project and the id and attempt returned by the render you intend to stop. Poll render_status until cancelled. An old attempt cannot stop a retry.",
  render_status: "Use the render job id, not the project ID. Once done, select the video index in files and call review_media. Stop on cancelled or error and inspect warnings.",
};
