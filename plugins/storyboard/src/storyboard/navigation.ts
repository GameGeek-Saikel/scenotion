import { signal } from "@preact/signals";
import { ids } from "../../../../src/plugins/catalog";
import type { ScriptField, StoryMarker } from "../../../../src/narration/storyboard";
import { activeEditorPage } from "../../../../editor/plugins/extensions";
import { panels } from "./Panels";

export const selectedShot = signal("");
export const scriptTab = signal<ScriptField>("draft");
export const numberOf = (index: number) => String(index + 1).padStart(2, "0");

export function openReference(marker: StoryMarker) {
  if ("shot" in marker) selectedShot.value = marker.shot;
  else scriptTab.value = marker.field;
  panels.reveal("shot" in marker ? "shot" : "writing");
  activeEditorPage.value = ids.storyboard + "/script";
}
