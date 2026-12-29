import type { ProjectData } from "@scenotion/ui";
import { slugify } from "../src/narration/model";
import { activatePlugins } from "./plugins/activate";

async function boot<T>(load: () => Promise<T>, project?: string) {
  try {
    await activatePlugins(project);
    return await load();
  } catch (e) {
    document.body.dataset.render = String(e);
    const message = document.createElement("p");
    message.textContent = "Scenotion · " + String(e);
    const link = document.createElement("a");
    link.href = "/?safe=1";
    link.textContent = "安全模式";
    document.body.append(message, link);
  }
}

export async function editor(project: any) {
  const params = new URLSearchParams(location.search);
  const id = params.get("library") || slugify(project.name);
  if (params.has("exportId") || params.has("cover"))
    return (await boot(() => import("./narration/renderEntry"), id))?.renderProject(project, params);
  return (await boot(() => import("./shell"), id))?.editor(project);
}

export async function index(projects: ProjectData[]) {
  return (await boot(() => import("./shell")))?.index(projects);
}
