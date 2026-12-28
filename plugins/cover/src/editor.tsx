/** @jsxImportSource preact */
import { lazy, Suspense } from "preact/compat";
import { ImagePlus } from "lucide-preact";
import { useApplication, usePreviewSettings } from "@scenotion/ui";
import type { Context } from "../../../src/plugins/sdk";
import type { CoverDeliveryProps } from "./cover/Export";
import { ids } from "../../../src/plugins/catalog";
import { error } from "../../../editor/narration/studio";
import { locked, needsVideo, timecode } from "../../../editor/workspace/shared";
import { t } from "../../../editor/i18n/messages";

const Designer = lazy(() => import("./cover/Designer"));
const Panels = lazy(() => import("./cover/Panels").then(m => ({ default: m.CoverPanels })));
const Export = lazy(() => import("./cover/Export"));

function Capture() {
  const { player } = useApplication();
  const { fps } = usePreviewSettings();
  async function grab(button: HTMLButtonElement) {
    player.togglePlayback(false);
    const canvas = button.closest(".preview")?.querySelector<HTMLCanvasElement>(".screen canvas");
    try {
      if (!canvas?.width || !canvas.height) throw Error();
      const clock = timecode(player.onFrameChanged.current, fps).replaceAll(":", "-");
      const data = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
      if (!data || !button.isConnected) throw Error();
      const { importImages } = await import("./cover/images");
      importImages([new File([data], t("sbFrame") + " " + clock + ".png", { type: "image/png" })], undefined, true);
    } catch { error.value = t("sbFrameError"); }
  }
  return <button class="icon cv-capture" title={t("cvCapture")} aria-label={t("cvCapture")}
    disabled={locked() || needsVideo()} onClick={e => void grab(e.currentTarget)}><ImagePlus /><span>{t("cvCapture")}</span></button>;
}

export default function activate(ctx: Context) {
  if (!ctx.project) return;
  ctx.editorPage("cover", "cvCover", () => (
    <Suspense fallback={null}><Designer /></Suspense>
  ), "image", {
    position: "afterVideo",
    panels: () => <Suspense fallback={null}><Panels /></Suspense>,
  });
  return {
    Capture, page: ids.cover + "/cover",
    Delivery: (props: CoverDeliveryProps) => <Suspense fallback={null}><Export {...props} /></Suspense>,
  };
}
