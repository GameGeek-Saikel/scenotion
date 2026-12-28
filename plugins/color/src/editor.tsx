/** @jsxImportSource preact */
import { lazy, Suspense } from "preact/compat";
import type { Context } from "../../../src/plugins/sdk";

const Grading = lazy(() => import("./grading/Grading"));
const Panels = lazy(() => import("./grading/Panels").then(m => ({ default: m.GradePanels })));

export default function activate(ctx: Context) {
  if (ctx.project) ctx.editorPage("grade", "cgPage", () =>
    <Suspense fallback={null}><Grading /></Suspense>, "palette", {
      position: "afterVideo",
      panels: () => <Suspense fallback={null}><Panels /></Suspense>,
    });
}
