import { coverFor, coverPixels, localizedArt, sizeKey, sourceLocale, type CoverOutput } from "../../../../src/narration/cover";
import type { Studio } from "../../../../src/narration/timeline";
import { CoverRenderer, exportImage } from "./render";

declare global {
  interface Window {
    __scenotionCoverOptions?: CoverOutput;
    __scenotionCover?: (size: string, base64: string) => Promise<void>;
  }
}

export async function deliverCovers(data: Studio, params: URLSearchParams) {
  const { script, revision } = data;
  const publish = params.get("cover") === "export";
  const language = publish ? params.get("locale")! : sourceLocale(script);
  const design = coverFor(script, language);
  if (!design) throw Error("Missing cover");
  if (!publish) {
    const size = design.outputs[0];
    const scale = Math.min(1, 800 / size.w, 450 / size.h);
    const canvas = await new CoverRenderer(script.project).render(localizedArt(script, language, size), language, scale, true);
    parent.postMessage({ type: "cover", image: canvas.toDataURL("image/jpeg", .88), revision }, location.origin);
    return;
  }
  if (!window.__scenotionCover || revision !== params.get("revision")) throw Error("Invalid cover request or stale revision");
  const options = window.__scenotionCoverOptions;
  if (!options) throw Error("Missing cover output settings");
  for (const size of options.outputs) {
    const blob = await exportImage(script, language, size, options);
    const reader = new FileReader();
    const result = new Promise<string>((resolve, reject) => {
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = () => reject(reader.error);
    });
    reader.readAsDataURL(blob);
    await window.__scenotionCover(sizeKey(coverPixels(size, options.resolution)), await result);
  }
  document.body.dataset.render = "done";
}
