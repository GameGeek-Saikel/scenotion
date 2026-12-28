import { z } from "zod";
import type { NarrationScript } from "../../../../src/narration/model";
import { scriptFields, shotFields, type StoryShot, type Storyboard } from "../../../../src/narration/storyboard.ts";
import { HttpError } from "../../../../server/files.ts";
import { storyImages } from "../../../../server/scriptFormat.ts";
import { id, seconds } from "./edit.ts";

const text = z.string().max(50000).optional();
const audio = z.string().regex(/^take-[a-f0-9-]{36}\.(m4a|mp4)$/).nullable().optional();
const shot = {
  id, scene: z.string().max(120).optional(), visual: text, dialogue: text, sound: text,
  duration: seconds.min(0.04).optional(),
  picture: z.string().regex(/^take-[a-f0-9-]{36}\.mp4$/).nullable().optional(),
  images: storyImages.optional(),
  audio, marker: z.union([seconds, z.literal("auto")]).nullable().optional(),
};

export const storyOperation = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("write"), field: z.enum(scriptFields), text: z.string().max(200000).optional(),
    marker: seconds.nullable().optional() }),
  z.strictObject({ op: z.literal("soundtrack"), file: audio.unwrap() }),
  z.strictObject({ op: z.literal("add"), ...shot, before: id.optional() }),
  z.strictObject({ op: z.literal("update"), ...shot }),
  z.strictObject({ op: z.literal("move"), id, before: id.optional() }),
  z.strictObject({ op: z.literal("remove"), id }),
]);

export function editStoryboard(script: NarrationScript, edits: z.output<typeof storyOperation>[]) {
  const next = structuredClone(script);
  const board: Storyboard = next.storyboard ??= { shots: [] };
  const { shots } = board;
  function index(id: string) {
    const at = shots.findIndex(shot => shot.id === id);
    if (at < 0) throw new HttpError(400, "Unknown storyboard shot: " + id);
    return at;
  }
  for (const edit of edits) {
    if (edit.op === "write") {
      if (edit.text === undefined && edit.marker === undefined) throw new HttpError(400, "Supply text or marker");
      if (edit.text !== undefined) board[edit.field] = edit.text;
      if (edit.marker === null) delete board.markers?.[edit.field];
      else if (edit.marker !== undefined) (board.markers ??= {})[edit.field] = edit.marker;
    } else if (edit.op === "soundtrack") {
      if (edit.file) board.soundtrack = edit.file;
      else delete board.soundtrack;
    } else if (edit.op === "remove" || edit.op === "move") {
      const [item] = shots.splice(index(edit.id), 1);
      if (edit.op === "move") shots.splice(edit.before ? index(edit.before) : shots.length, 0, item);
    } else {
      let item: StoryShot;
      if (edit.op === "add") {
        if (shots.some(s => s.id === edit.id)) throw new HttpError(400, "Duplicate storyboard shot: " + edit.id);
        item = { id: edit.id, duration: 3 };
        shots.splice(edit.before ? index(edit.before) : shots.length, 0, item);
      } else item = shots[index(edit.id)];
      for (const key of shotFields) {
        if (edit[key] !== undefined) item[key] = edit[key];
      }
      if (edit.duration !== undefined) item.duration = edit.duration;
      if (edit.images) item.images = edit.images;
      for (const key of ["picture", "audio", "marker"] as const) {
        if (edit[key] === null) delete item[key];
        else if (edit[key] !== undefined) Reflect.set(item, key, edit[key]);
      }
    }
  }
  return next;
}
