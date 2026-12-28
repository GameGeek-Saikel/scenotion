import path from "node:path";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import { z } from "zod";
import {
  accepts, builtins, defaultSelection, pluginApi, resolvePlugins, settingsFor,
  type Catalog, type Plan, type Plugin, type PluginSettings, type Selection,
} from "../src/plugins/catalog.ts";
import { atomicJson, HttpError, read } from "./files.ts";
import { managed, loadDocument, updateDocument } from "./projectFiles.ts";
import { digestOf, imageType, manifestSchema, pluginSettingsSchema, preparePackage, profilesSchema, selectionSchema, type Package } from "./pluginPackage.ts";

const root = path.resolve(process.env.SCENOTION_DATA_DIR || homedir(), ".scenotion");
const index = path.join(root, "plugins.json");
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const settingsSchema = z.strictObject({
  installed: z.record(z.string(), digest),
  manifests: z.record(digest, manifestSchema).default({}),
  global: selectionSchema,
  globalSettings: pluginSettingsSchema.default({}),
  projectSettings: z.record(z.string(), pluginSettingsSchema).default({}),
  projects: z.record(z.string(), selectionSchema),
  profiles: profilesSchema,
});
type Settings = z.infer<typeof settingsSchema>;
const empty: Settings = settingsSchema.parse({ installed: {}, global: defaultSelection, projects: {}, profiles: [] });
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const packageFile = (key: string) => path.join(root, "plugins", key + ".json");
const cache = new Map<string, Package>();
let settings: Promise<Settings> | undefined;
function configuration() {
  return settings ??= read(index, empty).then(value => settingsSchema.parse(value));
}
async function getPackage(key: string) {
  const saved = cache.get(key);
  if (saved) return saved;
  const data = await read<Package | null>(packageFile(key), null);
  if (!data || digestOf(data) !== key) throw new HttpError(409, "Plugin changed. Reinstall it.");
  cache.set(key, data);
  return data;
}

async function discover(config: Settings) {
  const local = await Promise.all(Object.entries(config.installed).map(async ([id, digest]): Promise<Plugin> => {
    try {
      // Older installations have no separate manifest. Migrate them on the next save.
      const manifest = config.manifests[digest] ??= (await getPackage(digest)).manifest;
      if (manifest.id !== id || id.startsWith("scenotion.")) throw Error("Invalid plugin ID");
      return { ...manifest, digest };
    } catch {
      return { id, name: id, version: "0.0.0", category: "本地", group: "本地", api: "*",
        digest, problem: "文件丢失或已更改，请重新安装" };
    }
  }));
  return { plugins: [...builtins, ...local], version: hash(config) };
}

// Reuse discovery results across studio requests. A write replaces the settings object.
const discovered = new WeakMap<Settings, ReturnType<typeof discover>>();
const plans = new Map<string, Plan>();
export async function pluginCatalog(project?: string, document?: { plugins?: Selection; pluginSettings?: PluginSettings }): Promise<Catalog> {
  const config = await configuration();
  const pending = discovered.get(config) ?? discover(config);
  discovered.set(config, pending);
  const { plugins, version } = await pending;
  const doc = project && managed(project) ? document ?? await loadDocument(project) : undefined;
  const overrides = project ? (doc ? doc.plugins : config.projects[project]) ?? {} : {};
  const projectSettings = project ? (doc ? doc.pluginSettings : config.projectSettings[project]) ?? {} : {};
  return {
    plugins: plugins.map(p => p.settings
      ? { ...p, values: settingsFor(p, config.globalSettings, projectSettings) } : p),
    global: { ...defaultSelection, ...config.global },
    globalSettings: config.globalSettings,
    profiles: config.profiles,
    ...(project && { project: overrides, projectSettings }),
    revision: hash([version, project, overrides, projectSettings]),
  };
}

export function planFor(catalog: Catalog) {
  const cached = plans.get(catalog.revision);
  if (cached) return cached;
  const plan = resolvePlugins(catalog.plugins, { ...catalog.global, ...catalog.project });
  if (plans.size >= 128) plans.clear();
  plans.set(catalog.revision, plan);
  return plan;
}

const operations = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("inspect"), upload: z.unknown() }),
  z.strictObject({ action: z.literal("install"), upload: z.unknown(), digest, trust: z.boolean(), revision: z.string() }),
  z.strictObject({ action: z.literal("uninstall"), id: z.string(), revision: z.string() }),
  z.strictObject({ action: z.literal("save"), scope: z.enum(["global", "project"]), selection: selectionSchema,
    profiles: profilesSchema, settings: pluginSettingsSchema.optional(), revision: z.string() }),
]);

// All mutations run in the narration server's serialized write queue.
export async function changePlugins(input: unknown, project?: string) {
  const parsed = operations.safeParse(input);
  if (!parsed.success) throw new HttpError(400, "Invalid plugin operation");
  const op = parsed.data;
  const catalog = await pluginCatalog(project);
  if (op.action !== "inspect" && op.revision !== catalog.revision)
    throw new HttpError(409, "插件配置已更改，请重新打开插件管理。");
  const config = structuredClone(await configuration());
  if (op.action === "inspect" || op.action === "install") {
    const data = await preparePackage(op.upload);
    const key = digestOf(data);
    const { manifest } = data;
    if (op.action === "inspect") return { manifest, digest: key, replacing: !!config.installed[manifest.id] };
    if (key !== op.digest || (Object.keys(data.code).length && !op.trust))
      throw new HttpError(403, "Review and authorize the exact package before installation.");
    if (!config.installed[manifest.id] && Object.keys(config.installed).length >= 128)
      throw new HttpError(400, "Plugin limit reached");
    await atomicJson(packageFile(key), data);
    cache.delete(key);
    config.manifests[key] = manifest;
    discovered.delete(await configuration());
    plans.clear();
    config.installed[manifest.id] = key;
    config.global[manifest.id] ??= false;
  } else if (op.action === "uninstall") {
    if (!Object.hasOwn(config.installed, op.id)) throw new HttpError(404, "Unknown local plugin");
    delete config.installed[op.id];
    delete config.global[op.id];
  } else {
    const effective = op.scope === "global" ? { ...defaultSelection, ...op.selection } : { ...catalog.global, ...op.selection };
    const plan = resolvePlugins(catalog.plugins, effective);
    if (Object.keys(plan.errors).length) throw new HttpError(409, Object.values(plan.errors).join("\n"));
    const previous = (op.scope === "global" ? catalog.globalSettings : catalog.projectSettings) ?? {};
    const values = op.settings ?? previous;
    for (const [id, fields] of Object.entries(values)) {
      const plugin = catalog.plugins.find(p => p.id === id);
      for (const [key, value] of Object.entries(fields)) {
        if (value === previous[id]?.[key]) continue;
        const field = plugin?.settings?.[key];
        if (!field || (op.scope === "project" && field.globalOnly) || !accepts(field, value))
          throw new HttpError(400, "Invalid setting · " + id + "." + key);
      }
    }
    if (op.scope === "global") {
      config.global = effective;
      config.globalSettings = values;
    } else {
      if (!project) throw new HttpError(400, "Open a project first.");
      if (hash(catalog.project) !== hash(op.selection) || hash(previous) !== hash(values)) {
        if (managed(project)) await updateDocument(project, { plugins: op.selection, pluginSettings: values });
        else {
          config.projects[project] = op.selection;
          config.projectSettings[project] = values;
        }
      }
    }
    config.profiles = op.profiles;
  }
  for (const key of Object.keys(config.manifests)) {
    if (!Object.values(config.installed).includes(key)) delete config.manifests[key];
  }
  if (hash(config) === hash(await configuration())) return pluginCatalog(project);
  await atomicJson(index, config);
  settings = Promise.resolve(config);
  plans.clear();
  cache.clear();
  return pluginCatalog(project);
}

export async function pluginImage(key: string, name: string) {
  if (Object.values((await configuration()).installed).includes(key)) {
    const { images } = await getPackage(key);
    if (images && Object.hasOwn(images, name)) {
      const bytes = Buffer.from(images[name], "base64");
      const type = imageType(bytes);
      if (type) return { bytes, type };
    }
  }
  throw new HttpError(404, "Unknown preview");
}

export async function clientModule(project: string | undefined, key: string, target: string) {
  if (target !== "editor" && target !== "render" && target !== "shared" && target !== "worklet") throw new HttpError(400, "Unknown entry");
  const { active } = planFor(await pluginCatalog(project));
  if (!active.some(p => p.digest === key && p.entries?.[target]))
    throw new HttpError(403, "Plugin inactive");
  return (await getPackage(key)).code[target]!;
}

export async function mixModule(plugin: Plugin) {
  if (!plugin.digest || !plugin.entries?.mix) throw Error("Missing mix module");
  const { code, manifest } = await getPackage(plugin.digest);
  if (manifest.id !== plugin.id || !code.mix) throw Error("Invalid mix module");
  return code.mix;
}

// Each export gets a fresh server instance. A worker limits stalls, not OS privileges.
export async function runServerPlugins(active: Plugin[], project: string, revision: string, languages: string[]) {
  for (const plugin of active) {
    if (!plugin.digest || !plugin.entries?.server) continue;
    const { code } = await getPackage(plugin.digest);
    const context = { api: pluginApi, project, revision, languages, plugins: active.map(p => p.id), settings: plugin.values ?? {} };
    const source = "import activate from 'data:text/javascript;base64," +
      Buffer.from(code.server!).toString("base64") + "';\n" +
      "import { parentPort, workerData } from 'node:worker_threads';\n" +
      "await activate(workerData); parentPort.postMessage('done');";
    const worker = new Worker(new URL("data:text/javascript;base64," + Buffer.from(source).toString("base64")),
      { workerData: context, execArgv: [] });
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("Timed out")), 15000);
        worker.once("message", value => { if (value === "done") resolve(); });
        worker.once("error", reject);
        worker.once("exit", () => { clearTimeout(timer); reject(Error("Worker stopped")); });
      });
    } catch (e) {
      throw Error(plugin.id + " · " + String(e));
    } finally {
      await worker.terminate();
    }
  }
}
