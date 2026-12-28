import { z } from "zod";
import type { Studio } from "../src/narration/timeline";
import { motionRequirements, projectMotion } from "../src/motion/project.ts";
import { type NativeMotion, motionId, nativeMotionSchema } from "../src/motion/schema.ts";
import { HttpError } from "./files.ts";
import { videoLanguageSchema } from "./videoLanguage.ts";
import { renderNative } from "./nativeRenderer.ts";
import { compileNative, fingerprint } from "./nativeCompiler.ts";
import { ids } from "../src/plugins/manifest.ts";

const inputs = z.record(z.string().max(64), z.union([z.string().max(240), z.number()]));
const params = {
  locale: videoLanguageSchema,
  fps: z.number().positive().max(240),
  variables: inputs.default({}),
};
const frameRequest = z.strictObject({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  ...params,
  source: z.string().max(104),
  seconds: z.number().min(0).max(600),
  width: z.number().int().positive().max(8192),
  height: z.number().int().positive().max(8192),
});

export const authoring = {
  id: motionId,
  action: z.enum(["read", "compile", "preview", "debug", "create", "update", "remove"]),
  scene: nativeMotionSchema.optional(),
  patches: z
    .array(z.strictObject({ find: z.string().min(1).max(131072), replace: z.string().max(131072) }))
    .min(1)
    .max(32)
    .optional(),
  times: z.array(z.number().min(0).max(600)).min(1).max(8).optional(),
  height: z.number().int().min(96).max(1080).optional(),
  locale: videoLanguageSchema.optional(),
  variables: params.variables,
};
const schema = z.object(authoring);
type Input = z.infer<typeof schema>;

function variables(scene: NativeMotion, overrides: Record<string, number | string>) {
  const fields = scene.fields ?? {};
  const values = Object.fromEntries(Object.entries(fields).map(([name, f]) => [name, f.initial]));
  for (const [name, value] of Object.entries(overrides)) {
    const f = Object.hasOwn(fields, name) ? fields[name] : undefined;
    if (
      !f ||
      (f.type === "number"
        ? typeof value !== "number" || value < f.min || value > f.max
        : typeof value !== "string" || (f.type === "color" && !/^#[a-f0-9]{6}$/i.test(value)))
    )
      throw new HttpError(400, "Invalid native motion variable: " + name);
    values[name] = value;
  }
  return values;
}
function checkPlugins(state: Studio, scene: NativeMotion) {
  for (const id of motionRequirements(scene))
    if (!state.plugins?.enabled.includes(id)) throw new HttpError(409, "Enable " + id);
}

// Reuse the verified revision during a burst of frames. Loading the studio also probes media and audio.
let recent: { project: string; revision: string; expires: number; state: Studio } | undefined;
type NativeSource = Studio | ((project: string) => Promise<Studio>);
export async function resolveNative(project: string, body: unknown, load: NativeSource) {
  const parsed = frameRequest.safeParse(body);
  if (!parsed.success) throw new HttpError(400, "Invalid native motion frame");
  const { revision, source, seconds, width, height, locale, fps, variables: args } = parsed.data;
  // Export pages own their snapshot. Never put it in the interactive preview cache.
  const cached = recent?.project === project && recent.revision === revision && recent.expires >= Date.now()
    ? recent.state : undefined;
  const state = typeof load === "function" ? cached ?? await load(project) : load;
  if (state.script.project !== project || state.revision !== revision)
    throw new HttpError(409, "Stale motion revision. Reload the project.");
  if (typeof load === "function" && !cached)
    recent = { project, revision, state, expires: Date.now() + 5000 };
  const scene = projectMotion(source, state.script);
  if (!scene || !("kind" in scene) || !state.tracks[locale] || width * height > 33554432)
    throw new HttpError(400, "Invalid native motion source or size");
  checkPlugins(state, scene);
  return {
    scene,
    hardware: state.plugins?.enabled.includes(ids.hardware),
    options: { project, width, height, locale, fps, variables: variables(scene, args) },
    seconds: Math.min(seconds, scene.duration),
  };
}

export async function nativeFrame(
  project: string,
  body: unknown,
  load: NativeSource,
  live = false,
) {
  const { scene, options, seconds, hardware } = await resolveNative(project, body, load);
  const { width, height } = options;
  const result = await renderNative(scene, options, [seconds], false, live && !!hardware);
  if (result.diagnostics.length) throw new HttpError(422, JSON.stringify(result.diagnostics));
  const { avc, png } = result.frames[0];
  if (avc) return { bytes: Buffer.from(avc, "base64"), format: "video/h264" };
  const bytes = Buffer.from(png, "base64");
  if (bytes.length < 33 || bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height)
    throw new HttpError(422, "Invalid native motion frame size");
  return { bytes, format: "image/png" };
}

export async function inspectNative(
  state: Studio,
  input: Input,
  sourceLanguage: string,
  limit: number,
  approve: () => void,
  save: (value: unknown) => Promise<unknown>,
) {
  const { action, id, patches, times = [0], locale = sourceLanguage } = input;
  const { script, revision } = state;
  const source = "project/" + id;
  const current = projectMotion(source, script);
  const info = { revision, source };
  if (current && !("kind" in current)) throw new HttpError(409, "This ID belongs to a structured motion");
  if (action === "create" && current) throw new HttpError(409, "Motion already exists");
  if (!current && ["read", "update", "remove"].includes(action)) throw new HttpError(404, "Unknown motion");
  if (action === "read" || action === "remove") {
    if (input.scene || patches) throw new HttpError(400, "Read and remove do not take code");
    if (action === "read") return { ...info, scene: current };
    const scenes = { ...script.motionScenes };
    delete scenes[id];
    return save({ ...script, motionScenes: scenes });
  }
  if (patches && (input.scene || !current)) throw new HttpError(400, "Patch an existing scene without supplying scene");
  if ((action === "update" || action === "create") && !input.scene && !patches)
    throw new HttpError(400, "Supply scene or patches");
  const base = input.scene ?? current;
  if (!base) throw new HttpError(400, "Supply a native scene");
  let code = base.code;
  for (const { find, replace } of patches ?? []) {
    const at = code.indexOf(find);
    if (at < 0 || at !== code.lastIndexOf(find))
      throw new HttpError(409, "Patch must match exactly once. Read current code.");
    code = code.slice(0, at) + replace + code.slice(at + find.length);
    if (code.length > 131072) throw new HttpError(400, "Scene too large");
  }
  const scene = nativeMotionSchema.parse({ ...base, code });
  checkPlugins(state, scene);
  const compiled = await compileNative(scene);
  if (Array.isArray(compiled)) return { ...info, ok: false, diagnostics: compiled };
  const details = {
    ...info,
    ok: true,
    hash: fingerprint(scene),
    imports: compiled.imports,
    requires: motionRequirements(scene),
  };
  if (action === "compile") return { ...details, diagnostics: [] };
  if (action === "create" || action === "update")
    return save({ ...script, motionScenes: { ...script.motionScenes, [id]: scene } });
  if (!state.tracks[locale] || times.some((t) => t >= scene.duration))
    throw new HttpError(400, "Check locale and times in [0,duration)");
  const settings = state.tracks[locale].settings;
  const fps = settings?.fps ?? 30;
  const scale = Math.min(
    1,
    Math.min(input.height ?? limit, limit) / (settings?.height ?? 1080),
    1920 / (settings?.width ?? 1920),
  );
  const width = Math.max(1, Math.round((settings?.width ?? 1920) * scale));
  const height = Math.max(1, Math.round((settings?.height ?? 1080) * scale));
  const options = { project: script.project, width, height, locale, fps, variables: variables(scene, input.variables) };
  approve();
  const result = await renderNative(scene, options, times, true);
  if (result.frames.reduce((n, f) => n + f.png.length, 0) > 8 * 1024 * 1024)
    throw new HttpError(400, "Request fewer or smaller frames");
  return {
    ...details,
    ok: !result.diagnostics.length,
    width,
    height,
    locale,
    fps,
    diagnostics: result.diagnostics,
    ...(action === "debug" && { logs: result.logs, variables: options.variables }),
    frames: result.frames.map(({ frame, frames, backend, adapter }, i) => ({
      seconds: times[i],
      frame,
      frames,
      backend,
      adapter,
    })),
    blocks: result.frames.map(({ png }) => ({ type: "image", mimeType: "image/png", data: png })),
  };
}
