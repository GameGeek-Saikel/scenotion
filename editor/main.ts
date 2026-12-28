import type { ProjectData } from "@scenotion/ui";
import { slugify } from "../src/narration/model";
import { activatePlugins } from "./plugins/activate";

async function boot(project?: string) {
  try {
    await activatePlugins(project);
    return await import("./shell");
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
  const id = new URLSearchParams(location.search).get("library") || slugify(project.name);
  return (await boot(id))?.editor(project);
}

export async function index(projects: ProjectData[]) {
  return (await boot())?.index(projects);
}
