import "@scenotion/ui/dist/style.css";
import "./workspace/workspace.css";
import "./workspace/preferences.css";
import "./workspace/direction.css";
import { installTooltips } from "./workspace/tooltips";
import { PluginButton } from "./plugins/Manager";
import { editor as mountEditor, PreviewStage, type ProjectData } from "@scenotion/ui";
import { runtime } from "./plugins/state";
import type { Player } from "@motion-canvas/core";
import { h, render } from "preact";
import { Workspace, Projects } from "./workspace/Workspace";
import { applyEditorLocale, installUiTranslation } from "./i18n";
import { attachPlayer, error, state } from "./narration/studio";
import { loadHardware } from "./narration/hardware";
import { prepareProject } from "./narration/renderEntry";

installTooltips(document);

export async function editor(project: any): Promise<void> {
  applyEditorLocale();
  const params = new URLSearchParams(location.search);
  void loadHardware();
  try {
    await prepareProject(project);
  } catch (e) {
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
