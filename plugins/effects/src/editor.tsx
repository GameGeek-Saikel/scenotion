/** @jsxImportSource preact */
import { lazy, Suspense } from "preact/compat";
import type { Context } from "../../../src/plugins/sdk";
import { Lane } from "./effects/Lane";
import { Inspector } from "./effects/Inspector";
import { focused, remove } from "./effects/actions";
import "./effects/effects.css";

const Library = lazy(() => import("./effects/Library"));

export default function activate(ctx: Context) {
  if (!ctx.project) return;
  return { Library: () => <Suspense fallback={null}><Library /></Suspense>, Lane, Inspector, remove, focused };
}
