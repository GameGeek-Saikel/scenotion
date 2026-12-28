import { z } from "zod";
import {
  copySize, createLayer, editArt, ensureCover, followsSource, groupOf, isLocked, linkCover,
  removeLayer, setSplit, sizeKey, sourceLocale, translationKey,
} from "../../../../src/narration/cover.ts";
import type { NarrationScript } from "../../../../src/narration/model";
import { imageFormats } from "../../../../src/plugins/media.ts";
import { coverSize, layerSchema } from "../../../../server/coverSchema.ts";
import { HttpError } from "../../../../server/files.ts";
import { id } from "./edit.ts";

const target = { size: coverSize.optional() };
export const coverOperation = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("link"), follow: z.boolean() }),
  z.strictObject({ op: z.literal("configure"), outputs: z.array(coverSize).min(1).max(16).optional(),
    split: z.boolean().optional(), format: z.enum(imageFormats).optional(), quality: z.number().min(1).max(100).optional() }),
  z.strictObject({ op: z.literal("background"), color: z.string().regex(/^#[0-9a-f]{6}$/i).nullable(), ...target }),
  z.strictObject({ op: z.literal("add"), value: layerSchema.partial().required({ id: true, kind: true }), before: id.optional(), ...target }),
  z.strictObject({ op: z.literal("update"), id, value: layerSchema.omit({ id: true, kind: true }).partial(), ...target }),
  z.strictObject({ op: z.literal("move"), id, before: id.optional(), ...target }),
  z.strictObject({ op: z.literal("remove"), id, ...target }),
]);

export function editCover(input: NarrationScript, language: string, edits: z.infer<typeof coverOperation>[]) {
  const script = structuredClone(input);
  for (const e of edits) {
    if (e.op === "link") {
      if (language === sourceLocale(script)) throw new HttpError(400, "Choose a secondary locale to change linking");
      linkCover(script, language, e.follow);
      continue;
    }
    const linked = followsSource(script, language);
    if (linked && e.op !== "update") throw new HttpError(409, "Detach the locale or edit the source layout");
    const cover = ensureCover(script, language);
    if (e.op === "configure") {
      if (e.outputs) cover.outputs = e.outputs;
      if (e.quality !== undefined) cover.quality = e.quality;
      if (e.format) cover.format = e.format;
      if (e.split !== undefined || e.outputs) {
        setSplit(cover, e.split ?? !!cover.split);
        if (!cover.split && !cover.art.layers.length) Object.assign(cover.art, copySize(cover.outputs[0]));
      }
      continue;
    }
    const size = e.size ?? cover.outputs[0];
    if (e.size && (!cover.split || !cover.outputs.some(s => sizeKey(s) === sizeKey(size))))
      throw new HttpError(400, "Use a selected size in separate layout mode");
    editArt(cover, size, art => {
      if (e.op === "background") { art.background = e.color ?? undefined; return; }
      const layers = art.layers;
      const find = (key: string) => {
        const l = layers.find(item => item.id === key);
        if (!l) throw new HttpError(404, "Unknown cover layer: " + key);
        return l;
      };
      const layer = e.op === "add" ? {
        ...createLayer(e.value.kind, art, e.value.name ?? e.value.id, e.value.id), ...e.value,
      } : find(e.id);
      if (e.op !== "add" && isLocked(art, layer) && !(e.op === "update" && !groupOf(art, layer)?.locked &&
          Object.keys(e.value).length === 1 && e.value.locked === false))
        throw new HttpError(423, "Locked cover layer");
      if (e.op === "update") {
        if (linked) {
          const field = layer.kind === "image" ? "file" : "text";
          if (!script.settings || !["image", "text"].includes(layer.kind) || typeof e.value[field] !== "string" ||
              Object.keys(e.value).length !== 1) throw new HttpError(409, "Linked locales can only replace text or images");
          const region = (script.settings.regions ??= {})[language] ??= {};
          const dict = region[field === "text" ? "coverTexts" : "coverImages"] ??= {};
          dict[translationKey(layer.id, cover.split ? sizeKey(size) : undefined)] = e.value[field]!;
        } else {
          if (e.value.parent && find(e.value.parent).locked) throw new HttpError(423, "Locked group");
          Object.assign(layer, e.value);
        }
      } else if (e.op === "remove") {
        if (layers.some(l => l.parent === layer.id && l.locked)) throw new HttpError(423, "Locked group member");
        removeLayer(art, e.id);
      } else {
        if (layer.parent && find(layer.parent).locked) throw new HttpError(423, "Locked group");
        if (e.op === "move") layers.splice(layers.indexOf(layer), 1);
        layers.splice(e.before ? layers.indexOf(find(e.before)) : layers.length, 0, layer);
      }
    });
  }
  return script;
}
