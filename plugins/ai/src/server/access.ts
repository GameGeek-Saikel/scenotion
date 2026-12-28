import { createHash, randomUUID } from "node:crypto";
import { ids, type Catalog } from "../../../../src/plugins/catalog.ts";
import { HttpError } from "../../../../server/files.ts";
import { planFor, pluginCatalog } from "../../../../server/plugins.ts";

export type Action = "read" | "edit" | "replace" | "draft" | "export";
export function access(catalog: Catalog) {
  const plan = planFor(catalog);
  const ai = plan.active.find(p => p.id === ids.ai);
  if (!ai) throw new HttpError(403, "Enable scenotion.ai in Plugins first.");
  // An imported project cannot grant more access than this computer allows.
  const modes = ["step", "standard", "auto"];
  const global = String(catalog.globalSettings?.[ids.ai]?.mode ?? "standard");
  const mode = modes[Math.min(modes.indexOf(global), modes.indexOf(String(ai.values?.mode ?? global)))] ?? "step";
  return { mode, plan, plugins: catalog.plugins, tier: ai.values?.tier ?? "pro", budget: Number(ai.values?.budget ?? 6000), height: Number(ai.values?.height ?? 540) };
}
export async function permissions(project?: string) {
  const global = await pluginCatalog();
  const defaults = access(global);
  return project ? access(await pluginCatalog(project)) : defaults;
}

type Request = {
  id: string; project?: string; projectName?: string; tool: string; args: unknown; expires: number;
  decision?: boolean;
};
const requests = new Map<string, Request>();
function expire() {
  for (const [key, value] of requests) if (value.expires <= Date.now()) requests.delete(key);
}
export function pending() {
  expire();
  return [...requests.values()].filter(r => r.decision === undefined);
}
export function decide(id: string, allow: boolean) {
  const request = pending().find(r => r.id === id);
  if (!request) throw new HttpError(404, "Approval expired");
  request.decision = allow;
}

export function authorize(mode: string, action: Action, session: string, project: string | undefined,
                          tool: string, args: unknown, identity?: unknown, projectName?: string) {
  if (action === "read" || mode === "auto" ||
    (mode === "standard" && action !== "replace" && action !== "export")) return;
  expire();
  const key = createHash("sha256").update(JSON.stringify([session, mode, project, tool, args, identity])).digest("hex");
  const previous = requests.get(key);
  if (previous?.decision !== undefined) {
    requests.delete(key);
    if (!previous.decision) throw new HttpError(403, "Request declined. Stop and ask the user.");
    return;
  }
  if (!previous && requests.size >= 32) throw new HttpError(429, "Too many pending approvals");
  const item = previous ?? { id: randomUUID(), project, projectName, tool, args, expires: Date.now() + 600000 };
  requests.set(key, item);
  throw new HttpError(409, "Approval required (" + item.id +
    "). Ask the user to open MCP in the library or editor toolbar. Retry identical arguments after approval within 10 minutes.");
}
