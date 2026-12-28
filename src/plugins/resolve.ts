import { satisfies } from "semver";
import { dependencies, ids, pluginApi, type Plugin, type Selection } from "./manifest.ts";

type SelectionErrors = Record<string, string>;
export type Plan = { active: Plugin[]; errors: SelectionErrors; warnings: SelectionErrors };

export function pluginSignature(plan: Plan) {
  return JSON.stringify(plan.active.map(p => {
    // Changing MCP discovery affects the next connection, not the current edit or render job.
    const values = p.id === ids.ai && p.values
      ? Object.fromEntries(Object.entries(p.values).filter(([key]) => key !== "tier")) : p.values;
    return [p.id, p.digest ?? p.version, ...(values ? [values] : [])];
  }));
}

// An explicit disable takes precedence. Optional edges never force activation or create cycles.
export function resolvePlugins(plugins: Plugin[], requested: Selection): Plan {
  const errors: SelectionErrors = Object.create(null);
  const warnings: SelectionErrors = Object.create(null);
  const wanted = (id: string) => requested[id] === true;
  const active: Plugin[] = [];
  const selected = plugins.filter(p => wanted(p.id));
  const byId = new Map<string, Plugin>();
  const required = new Map<Plugin, Record<string, string>>();
  for (const p of selected) {
    if (byId.has(p.id)) errors[p.id] = "重复的插件 ID · " + p.id;
    byId.set(p.id, p);
    required.set(p, dependencies(p, selected));
  }
  const done = new Set<string>();
  const visiting = new Set<string>();
  for (const id of Object.keys(requested))
    if (wanted(id) && !byId.has(id)) errors[id] = "未安装 · " + id;
  const owners = new Map<string, string>();
  for (const p of selected) {
    const claims = [
      ...(p.provides ?? []),
      ...(p.motions ?? []).map(name => "motion:" + name),
      ...(p.replaces ?? []).map(slot => "view:" + slot),
      ...(p.shortcuts ?? []).map(key => "shortcut:" + key),
    ];
    for (const key of claims) {
      const previous = owners.get(key);
      if (previous) {
        errors[p.id] = "冲突 · " + previous + " · " + key;
        errors[previous] = "冲突 · " + p.id + " · " + key;
      }
      owners.set(key, p.id);
    }
    if (p.problem) errors[p.id] = p.problem;
    if (!satisfies(pluginApi, p.api)) errors[p.id] = "需要 API " + p.api;
    for (const other of p.conflicts ?? []) {
      if (!byId.has(other)) continue;
      errors[p.id] = "冲突 · " + other;
      errors[other] = "冲突 · " + p.id;
    }
  }
  function visit(p: Plugin): boolean {
    if (errors[p.id]) return false;
    if (done.has(p.id)) return true;
    if (visiting.has(p.id)) {
      const cycle = [...visiting].slice([...visiting].indexOf(p.id));
      const reason = "循环依赖 · " + [...cycle, p.id].join(" → ");
      for (const id of cycle) errors[id] = reason;
      return false;
    }
    visiting.add(p.id);
    for (const [id, range] of Object.entries(required.get(p)!)) {
      const dep = byId.get(id);
      if (!dep || !satisfies(dep.version, range) || !visit(dep)) {
        errors[p.id] ??= "需要 · " + id + " " + range;
        break;
      }
    }
    visiting.delete(p.id);
    if (errors[p.id]) return false;
    done.add(p.id);
    active.push(p);
    return true;
  }
  for (const p of selected) visit(p);
  if (!active.some(p => p.optional)) return { active, errors, warnings };

  // Prefer optional services before their consumers, but never reverse a required edge.
  const ordered: Plugin[] = [];
  const scheduled = new Set<string>();
  function schedule(p: Plugin): boolean {
    if (scheduled.has(p.id)) return true;
    if (visiting.has(p.id)) return false;
    visiting.add(p.id);
    const ready = Object.keys(required.get(p)!).every(id => schedule(byId.get(id)!));
    if (ready) {
      for (const [id, range] of Object.entries(p.optional ?? {})) {
        const dep = byId.get(id);
        if (!dep || !done.has(id) || !satisfies(dep.version, range) || !schedule(dep))
          warnings[p.id] = [warnings[p.id], "可选依赖不可用 · " + id + " " + range].filter(Boolean).join(" / ");
      }
      scheduled.add(p.id);
      ordered.push(p);
    }
    visiting.delete(p.id);
    return ready;
  }
  active.forEach(schedule);
  return { active: ordered, errors, warnings };
}

export function togglePlugins(plugins: Plugin[], selection: Selection, ids: string[], on: boolean) {
  const next = { ...selection };
  const byId = new Map(plugins.map(p => [p.id, p]));
  // Resolve implicit owners against the entire batch, including a replacement
  // enabled in the same action as the resource pack that uses it.
  const batch = new Set(ids);
  const selected = plugins.filter(p => selection[p.id] || (on && batch.has(p.id)));
  const reverse = new Map<string, string[]>();
  if (!on) for (const p of selected) {
    for (const id of Object.keys(dependencies(p, selected))) {
      const consumers = reverse.get(id) ?? [];
      consumers.push(p.id);
      reverse.set(id, consumers);
    }
  }
  for (const id of batch) {
    next[id] = on;
    const plugin = byId.get(id);
    const related = on && plugin ? Object.keys(dependencies(plugin, selected)) : reverse.get(id) ?? [];
    for (const other of related) batch.add(other);
  }
  return next;
}
