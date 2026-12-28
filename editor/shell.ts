import "@scenotion/ui/dist/style.css";
import "./workspace/workspace.css";
import "./workspace/preferences.css";
import "./workspace/direction.css";
import { installTooltips } from "./workspace/tooltips";
import { PluginButton } from "./plugins/Manager";
import { editor as mountEditor, PreviewStage, type ProjectData } from "@scenotion/ui";
import { runtime } from "./plugins/state";
import type { FullSceneDescription, Player } from "@motion-canvas/core";
import { h, render } from "preact";
import { Workspace, Projects } from "./workspace/Workspace";
import { applyEditorLocale, installUiTranslation } from "./i18n";
import { attachPlayer, initialize, error, state } from "./narration/studio";
import { loadHardware } from "./narration/hardware";
import { adaptScenes, exportProject, renderCover } from "./narration/playback";

installTooltips(document);
window.addEventListener("scenotion:plugin-error", e => { error.value = (e as CustomEvent<string>).detail; });

export async function editor(project: any): Promise<void> {
  applyEditorLocale();
  const params = new URLSearchParams(location.search);
  const exporting = params.has("exportId") || params.has("cover");
  if (exporting) document.body.dataset.render = "running";
  else void loadHardware();
  try {
    project.scenes = await Promise.all(project.scenes.map((scene: FullSceneDescription) =>
      runtime.motions.get(scene.name)?.() ?? scene));
    await initialize(project);
    await adaptScenes(project);
    if (params.has("cover")) return await renderCover(project);
    if (exporting) return await exportProject(project, params);
  } catch (e) {
    if (exporting) {
      if (document.body.dataset.render !== "context-lost") document.body.dataset.render = String(e);
      if (params.has("cover")) parent.postMessage({ type: "cover" }, location.origin);
      return;
    }
    if (params.has("library")) {
      const link = document.createElement("a");
      link.href = "/";
      link.textContent = "← Scenotion · " + String(e);
      document.body.appendChild(link);
      return;
    }
    error.value = String(e);
  }
  applyEditorLocale();
  const plugin = { name: "@scenotion/editor", player: (player: Player) => attachPlayer(player, { PreviewStage, PluginButton }) };
  project.plugins ??= [];
  if (!project.plugins.some((value: any) => value?.name === plugin.name)) {
    project.plugins.push(plugin);
  }
  if (state.value?.library) project.name = state.value.script.project;
  if (!runtime.providers.appearance) installUiTranslation();
  mountEditor(project, Workspace);
  document.title = `${state.value?.library?.name ?? project.name} | Scenotion`;
}

export function index(projects: ProjectData[]): void {
  applyEditorLocale();
  if (!runtime.providers.appearance) installUiTranslation();
  render(h(Projects, { projects }), document.body.appendChild(document.createElement("main")));
  document.title = "Scenotion";
}
