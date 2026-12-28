import { sampleProject } from "../../../../src/narration/sample.ts";
import { picturePlan, planning, withPicturePlans } from "./plan.ts";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { ids, provider } from "../../../../src/plugins/catalog.ts";
import { setCaptionText, videoLanguages } from "../../../../src/narration/model.ts";
import { storyMarkers, storySpans } from "../../../../src/narration/storyboard.ts";
import { editStoryboard } from "./storyboard.ts";
import { editCover } from "./cover.ts";
import { blankCover, coverFor, coverPixels, coverSelection, followsSource } from "../../../../src/narration/cover.ts";
import { setCaption } from "../../../../src/narration/links.ts";
import { subtitles } from "../../../../src/narration/timeline.ts";
import { catalog, libraryAction } from "../../../../server/library.ts";
import { loadDocument, managed, projectFolder, snapshot } from "../../../../server/projectFiles.ts";
import { validateDelivery } from "../../../../server/delivery.ts";
import { cancelJob } from "../../../../server/renderQueue.ts";
import { legacyOptions, renderJob, startRender } from "../../../../server/render.ts";
import { checkScript, HttpError, motionSources, saveScript, studio, validateEdit } from "../../../../server/storage.ts";
import { authorize, decide, pending, permissions, type Action } from "./access.ts";
import { applyEdits, compute } from "./edit.ts";
import { contract, describe, paginate } from "./context.ts";
import { inspect } from "./media.ts";
import { importMedia, inbox, type Host } from "./import.ts";
import { descriptors, instructions, tools, type Call, type Tool } from "./tools.ts";
import { guide, topics } from "./guide.ts";

export function approvals(input?: Record<string, unknown>) {
  // An unchanged queue can include large script bodies. Keep toolbar polls small.
  if (input && "known" in input) {
    const poll = z.strictObject({ known: z.array(z.string().uuid()).max(32) }).safeParse(input);
    if (!poll.success) throw new HttpError(400, "Invalid approval poll");
    const items = pending();
    return isDeepStrictEqual(poll.data.known, items.map(item => item.id)) ? null : items;
  }
  if (input && Object.keys(input).length) {
    const result = z.strictObject({ id: z.string().uuid(), allow: z.boolean() }).safeParse(input);
    if (!result.success) throw new HttpError(400, "Expected an approval decision");
    decide(result.data.id, result.data.allow);
  }
  return pending();
}

export async function discover() {
  const { tier } = await permissions();
  return { tier, tools: descriptors, topics, instructions };
}

export async function invoke(host: Host, port: number, input: Record<string, unknown>) {
  const envelope = z.strictObject({ name: z.string(), args: z.record(z.string(), z.unknown()), session: z.string().uuid() }).safeParse(input);
  if (!envelope.success || !Object.hasOwn(tools, envelope.data.name)) throw new HttpError(400, "Unknown AI tool");
  const name = envelope.data.name as Tool;
  const result = tools[name].schema.safeParse(envelope.data.args);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new HttpError(400, issue.path.join(".") + " " + issue.message);
  }
  return execute(host, port, envelope.data.session, { name, args: result.data } as Call);
}

async function execute(host: Host, port: number, session: string, call: Call) {
  const { name, args } = call;
  const project = "project" in args ? args.project : name === "render_status" ? renderJob(args.id).project : undefined;
  const { mode, budget, plan, height, plugins } = await permissions(project);
  let projectName = name === "create_project" ? args.name : undefined;
  const approve = (action: Action, identity?: unknown) => authorize(mode, action, session, project, name, args, identity, projectName);
  switch (name) {
    case "guide": return paginate(guide[args.topic], args.offset, args.budget ?? budget);
    case "describe_schema": return paginate(contract(args.section), args.offset, args.budget ?? budget);
    case "list_projects": {
      const items = [];
      for (const item of (await catalog()).items) {
        if (item.kind !== "project" || item.problem) continue;
        try { await permissions(item.id); } catch { continue; }
        items.push({ project: item.id, name: item.name, entry: item.entry });
      }
      for (const key of [sampleProject.id, "footage"]) {
        if (items.some(i => i.entry === key) && key === sampleProject.id) continue;
        try { await permissions(key); } catch { continue; }
        items.push({ project: key, name: key === "footage" ? "Footage" : sampleProject.name, entry: key });
      }
      return items;
    }
    case "create_project": {
      approve("edit");
      const item = await libraryAction({ action: "new", ...args }) as { id: string };
      const created = await studio(item.id);
      return { project: item.id, revision: created.revision,
        ...(created.plugins?.enabled.includes(ids.storyboard) && { planning: planning(created.script.storyboard) }) };
    }
    case "cancel_render": {
      const job = renderJob(args.id);
      if (job.project !== args.project) throw new HttpError(404, "Unknown render job");
      const { id, attempt, status, cancelRequested, files } = cancelJob(job, args.attempt, () =>
        approve(job.draft ? "draft" : "export", job.attempt));
      return { id, attempt, status, cancelRequested, files };
    }
    case "render_status": {
      const job = renderJob(args.id);
      return args.preview ? job : { ...job, preview: undefined };
    }
  }
  const key = args.project;
  if (!managed(key) && key !== sampleProject.id && key !== "footage") throw new HttpError(404, "Use list_projects first");
  const state = await studio(key);
  projectName = state.library?.name;
  const { revision, script } = state;
  const source = script.settings?.sourceLanguage ?? videoLanguages(script.settings)[0];
  if ((name === "edit_cover" || ((name === "import_media" || name === "generation_brief") && args.kind === "cover")
    || (name === "review_media" && args.source.kind === "cover")) && !plan.active.some(p => p.id === ids.cover))
    throw new HttpError(409, "Enable " + ids.cover);
  if ((name === "edit_storyboard" || (name === "generation_brief" && args.shot)
    || (name === "import_media" && args.kind === "storyboard") || (name === "review_media" && args.source.kind === "storyboard"))
    && !plan.active.some(p => p.id === ids.storyboard)) throw new HttpError(409, "Enable " + ids.storyboard);
  if ("revision" in args && args.revision !== revision && !(name === "video_translation" && args.document === undefined))
    throw new HttpError(409, "Stale revision. Read project_context and rebase your change.");
  const projectTrack = (locale: string) => {
    const track = state.tracks[locale];
    if (!track) throw new HttpError(400, "Unknown language");
    return track;
  };
  async function checkpoint(identity?: unknown) {
    approve(name === "write_script" ? "replace" : "edit", identity);
    if (managed(key)) return snapshot(projectFolder(key), await loadDocument(key), "manual", "AI · " + name);
  }
  async function save(value: unknown, preview: boolean, full = false) {
    const next = await checkScript(key, await validateEdit(state, value));
    const changed = Object.keys({ ...script, ...next }).filter(k => !isDeepStrictEqual(Reflect.get(script, k), Reflect.get(next, k)));
    const timelines = videoLanguages(next.settings).map(language => {
      const t = compute(next, state, language, plan.active.flatMap(p => p.transitions ?? []));
      return { language, pictureEnd: t.pictureEnd, audioEnd: t.audioEnd, cues: t.cues.length,
        ...(changed.includes("transitions") && { transitions: t.transitions.slice(0, 20) }),
        warnings: t.clips.filter(c => c.warnings.length).slice(0, 20).map(c => [c.id, ...c.warnings]) };
    });
    const changes = (["video", "originals", "lines"] as const).flatMap(collection => {
      if (!changed.includes(collection)) return [];
      const before = new Map((script[collection] ?? []).map((item, i) => [item.id, { item, i }] as const));
      const records = next[collection] ?? [];
      const added: string[] = [], updated: string[] = [];
      records.forEach((item, i) => {
        const old = before.get(item.id);
        if (!old) added.push(item.id);
        else if (old.i !== i || !isDeepStrictEqual(old.item, item)) updated.push(item.id);
        before.delete(item.id);
      });
      const removed = [...before.keys()];
      const sample = (items: string[]) => ({ count: items.length, ids: items.slice(0, 20) });
      return [{ collection, added: sample(added), updated: sample(updated), removed: sample(removed) }];
    });
    const summary = { changed, changes, timelines, preview,
      ...(plan.active.some(p => p.id === ids.storyboard) && (name === "edit_storyboard" || changed.includes("storyboard"))
        && { planning: planning(next.storyboard) }),
      ...(changed.includes("motionScenes") && { motions: Object.keys({ ...script.motionScenes, ...next.motionScenes })
        .filter(id => !isDeepStrictEqual(script.motionScenes?.[id], next.motionScenes?.[id])).map(id => ({
          id, clips: next.video?.filter(c => c.source === "project/" + id).map(c => c.id) ?? [],
        })) }),
      ...(name === "edit_cover" && { cover: coverFor(next, args.locale ?? source)?.outputs }),
      ...(changed.includes("storyboard") && { storyboard: {
        shots: next.storyboard?.shots.length ?? 0, duration: storySpans(next.storyboard).at(-1)?.end ?? 0,
        markers: storyMarkers(next.storyboard).length,
      } }) };
    if (preview) return { ...summary, revision };
    const history = await checkpoint();
    await saveScript(key, next);
    const saved = await studio(key);
    return full ? { ...withPicturePlans(saved), history } : { ...summary, history, revision: saved.revision };
  }
  switch (name) {
    case "native_motion": {
      const { inspectNative } = await import("../../../../server/nativeMotion.ts");
      return inspectNative(state, args, source, height, () => approve("draft", revision),
        value => save(value, args.dryRun));
    }
    case "read_project": return { ...withPicturePlans(state), motions: await motionSources(key, script) };
    case "project_context": {
      const { value, ...meta } = await describe(state, args, plan, mode, plugins);
      return { ...meta, ...paginate(value, args.offset, args.budget ?? budget) };
    }
    case "write_script": return save(args.script, args.preview, true);
    case "edit_cover": {
      const lang = args.locale ?? source;
      projectTrack(lang);
      return save(editCover(script, lang, args.edits), args.preview);
    }
    case "edit_storyboard": return save(editStoryboard(script, args.edits), args.preview);
    case "edit_timeline": {
      if (args.edits.some(edit => edit.op === "videoTransform") && !plan.active.some(p => p.id === ids.videoTracks))
        throw new HttpError(409, "Enable " + ids.videoTracks);
      if (args.edits.some(edit => edit.op === "transition") && !plan.active.some(p => p.id === ids.effects))
        throw new HttpError(409, "Enable " + ids.effects);
      const lang = args.locale ?? source;
      projectTrack(lang);
      return save(applyEdits(state, lang, args.edits), args.preview);
    }
    case "align_caption": {
      const track = projectTrack(args.locale);
      const c = track.clips.find(c => c.id === args.line);
      if (!c) throw new HttpError(404, "Unknown line");
      const next = structuredClone(script);
      setCaption(next, track, c, args.start, args.duration ?? c.captionEnd - c.captionStart);
      return save(next, false, true);
    }
    case "edit_take": {
      const history = await checkpoint();
      const result = await host.patchTake({ ...args, lineId: args.line });
      return { ...result, revision: (await studio(key)).revision, history };
    }
    case "transcribe_take": {
      if (args.preview) {
        const result = await host.transcribeTake(state, args.locale, args.line, revision, true);
        if (!result) throw new HttpError(500, "Missing transcription preview");
        return { ...result, preview: true };
      }
      const history = await checkpoint();
      await host.transcribeTake(state, args.locale, args.line, revision);
      return { ...withPicturePlans(await studio(key)), history };
    }
    case "generation_brief": {
      const track = projectTrack(args.locale);
      if (args.kind === "cover") {
        const design = coverFor(script, args.locale) ?? blankCover();
        const resolution = coverSelection(script, args.locale, state.delivery?.coverOptions)?.resolution ?? "1080p";
        return { ...args, revision, inbox, canvas: { width: design.outputs[0].w, height: design.outputs[0].h },
          resolution, exportSizes: design.outputs.map(size => coverPixels(size, resolution)),
          outputs: design.outputs, alpha: true, formats: ["png", "jpg", "webp"],
          import: { project: key, revision, kind: "cover", filename: "REPLACE_WITH_BASENAME" } };
      }
      if (args.line && args.shot) throw new HttpError(400, "Choose one line or shot");
      const span = args.shot && storySpans(script.storyboard).find(s => s.shot.id === args.shot);
      if (args.shot && !span) throw new HttpError(404, "Unknown storyboard shot");
      const beat = picturePlan(script, track).find(item => item.lineId === args.line);
      if (args.line && !beat) throw new HttpError(404, "Unknown line");
      const start = args.start ?? beat?.start ?? (span ? span.start : 0);
      const end = args.end ?? beat?.end ?? (span ? span.end : Math.max(track.audioEnd, track.pictureEnd));
      if (end < start) throw new HttpError(400, "Check target range");
      const s = script.settings;
      return { ...args, revision, inbox, start, end, seconds: end - start, beat,
        ...(span && { storyboard: span.shot }),
        canvas: s && { width: s.width, height: s.height, fps: s.fps, sampleRate: s.sampleRate, channels: s.channels },
        import: { project: key, revision, locale: args.locale, line: args.kind === "speech" ? args.line : undefined,
          kind: span && args.kind === "image" ? "storyboard" : ["music", "sfx"].includes(args.kind) ? "audio" : args.kind,
          filename: "REPLACE_WITH_BASENAME" } };
    }
    case "import_recording":
    case "import_media": {
      const result = await importMedia(host, state, args, checkpoint);
      return { ...result, revision: (await studio(key)).revision };
    }
    case "review_media":
      if ("revision" in args.source && args.source.revision !== revision)
        throw new HttpError(409, "Stale revision. Read project_context and retry with current times.");
      if (args.output === "proxy" || args.source.kind === "timeline") approve("draft", revision);
      return inspect(state, args, height, port);
    case "video_translation": {
      if (!provider(plan, "video") || !plan.active.some(p => p.id === ids.cliff))
        throw new HttpError(409, "Enable CLIFF and video localization");
      const { videoTemplate, readVideo, mergeRegion } = await import("../../../../src/plugins/localization.ts");
      if (args.locale === source) throw new HttpError(400, "Choose a target language");
      if (args.document === undefined) return videoTemplate(state, source, args.locale);
      if (!script.settings) throw new HttpError(400, "Configure project settings first");
      const { default: core } = await import("../../../cliff/src/core.ts");
      const pack = readVideo(core(), args.document, state, source, args.values);
      if (pack.locale !== args.locale) throw new HttpError(400, "Translation locale mismatch");
      const next = structuredClone(script);
      next.settings = mergeRegion(script.settings, args.locale, pack.region);
      (next.captions ??= {})[args.locale] ??= true;
      for (const line of next.lines) if (Object.hasOwn(pack.captions, line.id))
        setCaptionText(line, args.locale, pack.captions[line.id], source, pack.statuses[line.id]);
      return save(next, args.preview);
    }
    case "export_captions": return subtitles(projectTrack(args.locale).cues, args.format);
    case "render_bilingual":
      approve(args.draft ? "draft" : "export");
      return startRender(state, port, args.draft);
    case "render_video": {
      const track = projectTrack(args.language === "*" ? source : args.language);
      if (args.draft && args.encoding) throw new HttpError(400, "Encoding overrides require draft:false");
      const disabled = (rows?: { disabled?: boolean }[]) => rows?.flatMap((r, i) => r.disabled ? [i] : []) ?? [];
      const { data: overrides } = z.record(z.string(), z.unknown()).safeParse(args.encoding?.coverOptions);
      // A single-language client may name the translated cover. The explicit source profile wins.
      const alias = overrides && args.language !== "*" && Object.hasOwn(overrides, args.language) &&
        !Object.hasOwn(overrides, source) && followsSource(script, args.language);
      const options = validateDelivery({
        ...legacyOptions(state), hidden: disabled(script.videoTracks), muted: disabled(script.audioTracks),
        ...(!args.draft && state.delivery?.coverOptions && { coverOptions: state.delivery.coverOptions }),
        captions: track.captions && track.captionTrackVisible, individual: false, scenes: [],
        ...args.encoding, ...(alias && { coverOptions: { ...overrides, [source]: overrides[args.language] } }),
        name: args.name ?? (args.draft ? "Review" : "Export"), folder: "",
        language: args.language, range: args.range,
      }, state);
      approve(args.draft ? "draft" : "export");
      return startRender(state, port, args.draft, options);
    }
  }
}
