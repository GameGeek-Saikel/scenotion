import type { Project } from "@motion-canvas/core";
import { applyEditorLocale } from "../i18n";
import { runtime } from "../plugins/state";
import { RenderContextLost } from "./floatCanvas";
import { adaptScenes, exportProject, renderCover } from "./playback";
import { error, initialize } from "./studio";

window.addEventListener("scenotion:plugin-error", e => { error.value = (e as CustomEvent<string>).detail; });

export async function prepareProject(project: Project) {
  project.scenes = await Promise.all(project.scenes.map(scene =>
    runtime.motions.get(scene.name)?.() ?? scene));
  await initialize(project);
  await adaptScenes(project);
}

// Video and cover pages share scene setup with the editor, without mounting its workspace.
export async function renderProject(project: Project, params: URLSearchParams) {
  applyEditorLocale();
  document.body.dataset.render = "running";
  try {
    await prepareProject(project);
    if (params.has("cover")) return await renderCover(project);
    return await exportProject(project, params);
  } catch (e) {
    if (document.body.dataset.render !== "context-lost")
      document.body.dataset.render = e instanceof RenderContextLost ? "context-lost" : String(e);
    if (params.has("cover")) parent.postMessage({ type: "cover" }, location.origin);
  }
}
