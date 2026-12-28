import { maxStoryImageBytes, maxStoryImages, storySpans, type Storyboard, type StoryImage } from "../../../../src/narration/storyboard";
import { t } from "../../../../editor/i18n/messages";
import { BASE, readJson } from "../../../../editor/narration/api";
import { action, error, state } from "../../../../editor/narration/studio";
import { locked } from "../../../../editor/workspace/shared";
import { change, newShotId } from "./draft";
import { selectedShot } from "./navigation";
import { panels } from "./Panels";

export const imageAccept = "image/png,image/jpeg,image/webp";

export function imageUrl(file: string, full = false) {
  const project = state.value!.script.project;
  return BASE + "/storyboard-image?" + new URLSearchParams({ project, file, thumb: full ? "0" : "1" });
}

export async function uploadImage(blob: Blob, name: string) {
  if (!blob.size || blob.size > maxStoryImageBytes) throw Error(t("sbImageSize"));
  const params = new URLSearchParams({ project: state.peek()!.script.project, name });
  const response = await fetch(BASE + "/storyboard-image?" + params, { method: "POST", body: blob });
  if (response.status === 415) throw Error(t("sbImageFormat"));
  return readJson<StoryImage>(response);
}

export function attachImages(board: Storyboard, id: string, images: StoryImage[], primary = false) {
  let shot = board.shots.find(s => s.id === id);
  if (!shot) {
    if (id) throw Error(t("sbConflict"));
    if (board.shots.length >= 2000 || (storySpans(board).at(-1)?.end ?? 0) + 3 > 86400)
      throw Error(t("sbLimit"));
    shot = { id: newShotId(), duration: 3 };
    board.shots.push(shot);
  }
  const existing = shot.images ?? [];
  const all = primary ? [...images, ...existing] : [...existing, ...images];
  shot.images = [...new Map(all.map(image => [image.file, image])).values()];
  if (shot.images.length > maxStoryImages) throw Error(t("sbImageLimit"));
  return shot.id;
}

export function importImages(files: FileList, shot = "") {
  const batch = Array.from(files);
  if (!batch.length) return;
  if (locked()) { error.value = t("sbImageBusy"); return; }
  void action(async () => {
    if (batch.length > maxStoryImages) throw Error(t("sbImageLimit"));
    const images: StoryImage[] = [];
    for (const file of batch) images.push(await uploadImage(file, file.name));
    let id = shot;
    change(board => { id = attachImages(board, shot, images); });
    selectedShot.value = id;
    panels.reveal("shot");
  });
}
