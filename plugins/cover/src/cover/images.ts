import { maxStoryImageBytes, type StoryImage } from "../../../../src/narration/storyboard";
import { createLayer } from "../../../../src/narration/cover";
import { BASE, readJson } from "../../../../editor/narration/api";
import { action, error, state } from "../../../../editor/narration/studio";
import { locked } from "../../../../editor/workspace/shared";
import { t } from "../../../../editor/i18n/messages";
import { runtime } from "../../../../editor/plugins/state";
import { activeEditorPage } from "../../../../editor/plugins/extensions";
import { ids } from "../../../../src/plugins/catalog";
import { blobOf, surface } from "./render";
import { failed, linked, modify, patchLayer, select, tool, uid } from "./draft";

async function upload(blob: Blob, name: string) {
  if (!blob.size || blob.size > maxStoryImageBytes) throw Error(t("sbImageSize"));
  const extra = /\.jxl$/i.test(name) || blob.type === "image/jxl" ? "jxl"
    : /\.avif$/i.test(name) || blob.type === "image/avif" ? "avif" : undefined;
  if (extra) {
    if (!runtime.formats) throw Error(t("cvNeedFormats"));
    const data = await runtime.formats.decodeImage(blob, extra);
    if (!data || data.width * data.height > 40000000) throw Error(t("sbImageFormat"));
    const canvas = surface(data.width, data.height);
    canvas.getContext("2d")!.putImageData(data, 0, 0);
    blob = await blobOf(canvas);
    if (blob.size > maxStoryImageBytes) throw Error(t("sbImageSize"));
  }
  const params = new URLSearchParams({ project: state.peek()!.script.project, name });
  const response = await fetch(BASE + "/cover-image?" + params, { method: "POST", body: blob });
  if (response.status === 415) throw Error(t("sbImageFormat"));
  return readJson<StoryImage>(response);
}

export function importImages(files: File[], replace?: string, navigate = false) {
  if (!files.length || failed.peek()) return;
  if (locked()) { error.value = t("sbImageBusy"); return; }
  void action(async () => {
    if (files.length > 256) throw Error(t("cvLimit"));
    const images: StoryImage[] = [];
    for (const file of files) images.push(await upload(file, file.name));
    if (replace) {
      patchLayer(replace, { file: images[0].file, ...(!linked.peek() && { name: images[0].name }) });
    } else {
      modify(art => {
        if (art.layers.length + images.length > 256) throw Error(t("cvLimit"));
        for (const { name, file } of images) {
          const layer = createLayer("image", art, name, uid());
          if (art.layers.length) {
            layer.w *= .68;
            layer.h *= .68;
            layer.fit = "contain";
          }
          art.layers.push({ ...layer, file });
          select(layer.id);
        }
      });
    }
    tool.value = "move";
    if (navigate) activeEditorPage.value = ids.cover + "/cover";
  });
}
