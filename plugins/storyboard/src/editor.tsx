/** @jsxImportSource preact */
import { lazy, Suspense } from "preact/compat";
import type { Context } from "../../../src/plugins/sdk";
import { storyMarkers } from "../../../src/narration/storyboard";
import type { MarkerProps } from "./storyboard/Markers";

const Storyboard = lazy(() => import("./storyboard/Storyboard"));
const Panels = lazy(() => import("./storyboard/Panels").then(module => ({ default: module.StoryPanels })));
const Markers = lazy(() => import("./storyboard/Markers"));
const Capture = lazy(() => import("./storyboard/Capture"));
const MarkerMenu = lazy(() => import("./storyboard/Markers").then(module => ({ default: module.MarkerMenu })));

export default function activate(ctx: Context) {
  if (!ctx.project) return;
  ctx.editorPage("script", "sbScript", () => (
    <Suspense fallback={null}><Storyboard /></Suspense>
  ), "file", {
    position: "beforeVideo",
    panels: () => <Suspense fallback={null}><Panels /></Suspense>,
  });
  return {
    markers: storyMarkers,
    Capture: () => <Suspense fallback={null}><Capture /></Suspense>,
    MarkerMenu: () => <Suspense fallback={null}><MarkerMenu /></Suspense>,
    Markers: (props: MarkerProps) => (
      <Suspense fallback={props.pins.map(pin => pin.button(false))}><Markers {...props} /></Suspense>
    ),
  };
}
