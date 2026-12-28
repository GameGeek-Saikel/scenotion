import { dependencies, ids, pluginApi, type Plan, type Plugin } from "../../../../src/plugins/catalog.ts";
import { HttpError } from "../../../../server/files.ts";
import type { Tool } from "./tools";
import type { topics } from "./guide";

type Route = { guide?: keyof typeof topics; sections?: string[]; tools?: Tool[]; editorOnly?: boolean };
const routes: Record<typeof ids[keyof typeof ids], Route> = {
  [ids.audio]: { guide: "audio", sections: ["audio"], tools: ["edit_timeline", "edit_take", "review_media"] },
  [ids.videoTracks]: { guide: "edit", sections: ["videoTracks"], tools: ["edit_timeline"] },
  [ids.appearance]: { editorOnly: true },
  [ids.code]: { guide: "motion", sections: ["motionPresets", "motions"], tools: ["edit_timeline"] },
  [ids.three]: { guide: "three", sections: ["motionPresets", "motions"], tools: ["native_motion", "edit_timeline"] },
  [ids.math]: { guide: "motion", sections: ["motions"], tools: ["native_motion", "edit_timeline"] },
  [ids.cliff]: { guide: "localize", tools: ["video_translation"] },
  [ids.ui]: { editorOnly: true },
  [ids.video]: { guide: "localize", sections: ["timeline"], tools: ["video_translation", "export_captions"] },
  [ids.color]: { guide: "review", sections: ["video"], tools: ["edit_timeline", "review_media"] },
  [ids.hardware]: { guide: "deliver", sections: ["delivery"], tools: ["render_video"] },
  [ids.formats]: { guide: "deliver", sections: ["assets", "delivery", "cover"], tools: ["import_media", "render_video"] },
  [ids.storyboard]: { guide: "plan", sections: ["storyboard", "markers"], tools: ["edit_storyboard", "generation_brief"] },
  [ids.cover]: { guide: "generate", sections: ["cover"], tools: ["edit_cover", "review_media"] },
  [ids.effects]: { guide: "edit", sections: ["transitions"], tools: ["edit_timeline"] },
  [ids.ai]: { guide: "start", sections: ["overview", "plugins", "preflight"], tools: ["project_context", "guide"] },
};

// Local packages can contribute to several of the same editing tools.
function routeFor(plugin: Plugin): Route {
  if (Object.hasOwn(routes, plugin.id)) return routes[plugin.id as keyof typeof routes];
  const contributions: Route[] = [];
  if (plugin.motions?.length) contributions.push({ guide: "motion", sections: ["motions"], tools: ["edit_timeline"] });
  if (plugin.transitions?.length) contributions.push(routes[ids.effects]);
  for (const kind of plugin.provides ?? []) contributions.push(routes[ids[kind]]);
  if (!contributions.length) return {};
  return {
    guide: contributions.find(r => r.guide)?.guide,
    sections: [...new Set(contributions.flatMap(r => r.sections ?? []))],
    tools: [...new Set(contributions.flatMap(r => r.tools ?? []))],
    editorOnly: contributions.every(r => r.editorOnly) || undefined,
  };
}

export function capabilities(plugins: Plugin[], plan: Plan, id?: string) {
  const enabled = new Set(plan.active.map(p => p.id));
  const items = plugins.filter(p => !id || p.id === id).map(p => {
    return {
      id: p.id, name: p.name, version: p.version, enabled: enabled.has(p.id),
      description: p.description, error: plan.errors[p.id] ?? p.problem,
      ...routeFor(p),
      ...((p.id === ids.three || p.id === ids.math) && { nativeRequires: [p.id] }),
      ...(!Object.hasOwn(routes, p.id) && { provides: p.provides, motions: p.motions, transitions: p.transitions?.map(t => t.id) }),
      ...(id && {
        category: p.category, api: p.api, requires: dependencies(p, plan.active), optional: p.optional,
        warning: plan.warnings[p.id], provides: p.provides, motions: p.motions, transitions: p.transitions,
        replaces: p.replaces, settings: p.settings, resources: Object.keys(p.resources ?? {}),
      }),
    };
  });
  if (id && !items.length) throw new HttpError(404, "Unknown plugin");
  return { api: pluginApi, core: { native_motion: { format: "tsx", guide: "motion", section: "motions", requires: [] } },
    plugins: items, next: "Use enabled plugins only. Filter by id for dependencies, settings schema and contributions." };
}
