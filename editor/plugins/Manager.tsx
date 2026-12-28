/** @jsxImportSource preact */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Archive, Check, FolderPlus, Layers, Plus, Puzzle, Search, Trash2, TriangleAlert, X } from "lucide-preact";
import {
  defaultSelection, resolvePlugins, togglePlugins,
  type Catalog, type Manifest, type Selection, type PluginSettings,
} from "../../src/plugins/catalog";
import { t } from "../i18n/messages";
import { pluginStatus } from "../../src/plugins/status";
import { action, busy, phase, state } from "../narration/studio";
import { post } from "../workspace/libraryApi";
import { runtime } from "./state";
import { Dependencies, label, matchesSearch, nameOf, Overview, PluginIcon } from "./PluginDetails";
import { Configuration } from "./PluginSettings";
import { usePreferences } from "./InterfacePreferences";
import "./manager.css";

type Review = { manifest: Manifest; upload: object; digest: string; replacing: boolean; source: string };
const dirty = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
const byline = ({ version, author }: Manifest) => author ? version + " · " + author : version;
const matches = (a: Selection, b: Selection) =>
  Object.keys({ ...a, ...b }).every(id => !!a[id] === !!b[id]);
const matchesOverrides = (a: Selection, b: Selection) =>
  Object.keys({ ...a, ...b }).every(id => a[id] === b[id]);

async function base64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(file);
  });
}

export function McpRequests() {
  const Button = runtime.ai?.RequestButton;
  return Button ? <Button /> : null;
}

export function PluginButton({ onOpen }: { onOpen?: () => void }) {
  const [open, show] = useState(false);
  const missing = state.value?.plugins?.missing ?? [];
  const warning = missing.length || runtime.issues.length;
  return <>
    <button class={(onOpen ? "" : "icon ") + "plugin-button" + (warning ? " warning" : "")}
      role={onOpen ? "menuitem" : undefined}
      title={warning ? [label("Manager"), ...missing, ...runtime.issues].join("\n") : label("Manager")}
      aria-label={label("Manager")} disabled={busy.value || phase.value !== "idle"}
      onClick={onOpen ?? (() => void action(async () => show(true)))}>
      {warning ? <TriangleAlert /> : <Puzzle />}{onOpen && label("Manager")}
    </button>
    {open && <PluginManager close={() => show(false)} />}
  </>;
}

export function PluginManager({ close }: { close: () => void }) {
  const route = "/plugins" + (runtime.project ? "?project=" + encodeURIComponent(runtime.project) : "");
  const script = state.value?.script;
  const dialog = useRef<HTMLDialogElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const archive = useRef<HTMLInputElement>(null);
  const [catalog, update] = useState(runtime.catalog!);
  const { plugins, profiles, revision } = catalog;
  const [project, switchScope] = useState(!!runtime.project);
  const base = project ? catalog.project! : catalog.global;
  const [draft, set] = useState(base);
  const [saved, setSaved] = useState(profiles);
  const [filter, search] = useState("");
  const [category, select] = useState("");
  const [review, inspect] = useState<Review>();
  const [trust, authorize] = useState(false);
  const [problem, fail] = useState("");
  const [waiting, wait] = useState(false);
  const [focus, choose] = useState("");
  const [tab, changeTab] = useState("Overview");
  const [profile, setProfile] = useState("");
  const preferences = usePreferences();
  const baseSettings = (project ? catalog.projectSettings : catalog.globalSettings) ?? {};
  const [settings, setSettings] = useState<PluginSettings>(baseSettings);
  const before = project ? { ...catalog.global, ...base } : base;
  const effective = useMemo(() => project ? { ...catalog.global, ...draft } : draft, [project, catalog.global, draft]);
  const plan = useMemo(() => resolvePlugins(plugins, effective), [plugins, effective]);
  const { errors, warnings, active } = plan;
  const missing = project && script ? pluginStatus(plan, script).missing.filter(id => !errors[id]) : [];
  const selected = plugins.filter(item => effective[item.id]);
  const diff = plugins.filter(p => !!before[p.id] !== !!effective[p.id]);
  const changed = (project ? !matchesOverrides(base, draft) : !matches(before, effective)) || dirty(profiles, saved)
    || dirty(baseSettings, settings) || preferences.changed;
  const unavailable = Object.keys(errors).filter(id => !plugins.some(p => p.id === id));
  const groups = new Map<string, typeof plugins>();
  const query = filter.trim().toLowerCase();
  for (const p of plugins) {
    if (category && p.category !== category) continue;
    if (!matchesSearch(p, query)) continue;
    if (!groups.has(p.group)) groups.set(p.group, []);
    groups.get(p.group)!.push(p);
  }
  const visible = [...groups.values()].flat();
  const current = visible.find(p => p.id === focus) ?? visible[0];
  const combinations = [
    ...(project ? [{ name: label("Inherit"), plugins: catalog.global, key: "global" }] : []),
    { name: label("Defaults"), plugins: defaultSelection, key: "default" },
    ...saved.map(p => ({ ...p, key: "saved:" + p.name, plugins: { ...defaultSelection, ...p.plugins } })),
  ];
  const match = combinations.find(c => c.key === profile && matches(effective, c.plugins))
    ?? combinations.find(c => matches(effective, c.plugins) && (c.key !== "global" || !Object.keys(draft).length));
  function selectCombination(key: string) {
    const entry = combinations.find(c => c.key === key);
    if (!entry) return;
    if (key === "global") set({});
    else apply(entry.plugins);
    setProfile(key);
    select("");
    search("");
  }
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/__scenotion/narration" + route, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error(await response.text());
        const fresh: Catalog = await response.json();
        if (controller.signal.aborted || fresh.revision === catalog.revision) return;
        runtime.catalog = fresh;
        update(fresh);
        set(project ? fresh.project! : fresh.global);
        setSaved(fresh.profiles);
        setSettings((project ? fresh.projectSettings : fresh.globalSettings) ?? {});
        fail(label("Reload"));
      }).catch(e => { if (!controller.signal.aborted) fail(String(e)); });
    dialog.current!.showModal();
    folder.current!.setAttribute("webkitdirectory", "");
    return () => controller.abort();
  }, []);
  function dismiss() {
    if (waiting) return;
    if (review) return inspect(undefined);
    if (!changed || confirm(label("Discard"))) close();
  }
  function apply(selection: Selection) {
    const complete = { ...Object.fromEntries(plugins.map(p => [p.id, false])), ...selection };
    set(project ? Object.fromEntries(Object.entries(complete)
      .filter(([id, value]) => value !== !!catalog.global[id])) : complete);
  }
  function toggle(ids: string[], on: boolean) {
    setProfile("");
    apply(togglePlugins(plugins, effective, ids, on));
  }
  function scope(next: boolean) {
    if (next === project || (changed && !confirm(label("Discard")))) return;
    switchScope(next);
    preferences.reset();
    setProfile("");
    setSettings((next ? catalog.projectSettings : catalog.globalSettings) ?? {});
    set(next ? catalog.project! : catalog.global);
    setSaved(profiles);
    fail("");
  }
  async function run(fn: () => Promise<void>) {
    if (waiting) return;
    fail("");
    wait(true);
    try { await fn(); } catch (e) { fail(e instanceof Error ? e.message : String(e)); }
    finally { wait(false); }
  }
  function reviewFiles(input: HTMLInputElement, zip: boolean) {
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (!files.length) return;
    void run(async () => {
      if (files.length > 256 || files.reduce((sum, f) => sum + f.size, 0) > 8 * 1024 * 1024)
        throw Error(label("Large"));
      const upload = zip ? { zip: await base64(files[0]) } : {
        files: await Promise.all(files.map(async file => ({
          name: file.webkitRelativePath,
          ...(/\.(png|jpe?g|webp)$/i.test(file.name) ? { base64: await base64(file) } : { text: await file.text() }),
        }))),
      };
      const result = await post<Review>(route, { action: "inspect", upload });
      authorize(false);
      inspect({ ...result, upload, source: zip ? files[0].name : files[0].webkitRelativePath.split("/")[0] });
    });
  }
  function save() {
    void run(async () => {
      await post(route, { action: "save", scope: project ? "project" : "global", selection: draft, profiles: saved, settings, revision });
      const url = new URL(location.href);
      url.searchParams.delete("safe");
      history.replaceState(null, "", url);
      preferences.save();
    });
  }
  async function install() {
    const { upload, digest, manifest, replacing } = review!;
    const next = await post<Catalog>(route, { action: "install", upload, digest, trust, revision });
    if (replacing) return location.reload();
    runtime.catalog = next;
    update(next);
    set(project ? next.project! : next.global);
    inspect(undefined);
    select("");
    search(manifest.id);
    choose(manifest.id);
    changeTab("Overview");
  }
  const comboDialog = useRef<HTMLDialogElement>(null);
  const [comboName, rename] = useState("");
  const [confirmReplace, setConfirmReplace] = useState(false);
  const name = comboName.trim();
  const exists = saved.some(p => p.name === name);
  const atLimit = saved.length >= 100 && !exists;
  function combo() {
    if (!name || atLimit) return;
    if (exists && !confirmReplace) return setConfirmReplace(true);
    comboDialog.current?.close();
    setProfile("saved:" + name);
    setSaved([...saved.filter(p => p.name !== name), { name, plugins: { ...effective } }]);
  }
  const blocked = Object.keys(errors).length > 0;
  const entries = Object.entries(review?.manifest.entries ?? {});
  return <dialog class="plugin-manager" data-review={!!review} ref={dialog} aria-label={label("Manager")}
    onCancel={e => { e.preventDefault(); dismiss(); }} onKeyDown={e => e.stopPropagation()}>
    <header>
      <Puzzle /><h2>{label(review ? "Review" : "Manager")}</h2>
      {!review && <span>{label("Enabled")} {active.length} / {plugins.length}</span>}
      <div class="grow" />
      {!review && runtime.project && <div class="pm-scope">
        <button aria-pressed={!project} onClick={() => scope(false)}>{label("Global")}</button>
        <button aria-pressed={project} onClick={() => scope(true)}>{label("Project")}</button>
      </div>}
      <button class="icon" title={t("close")} onClick={dismiss}><X /></button>
    </header>
    <dialog class="pm-profile-dialog" ref={comboDialog} aria-label={label("New")} onCancel={e => e.stopPropagation()}>
      <form onSubmit={e => { e.preventDefault(); combo(); }}>
        <h3>{label("New")}</h3>
        <label>{label("Name")}
          <input autoFocus maxLength={100} value={comboName} onInput={e => {
            rename(e.currentTarget.value);
            setConfirmReplace(false);
          }} />
        </label>
        {atLimit && <span role="alert">{label("Limit")}</span>}
        {confirmReplace && <span role="alert">{label("Overwrite")}</span>}
        <div>
          <button type="button" onClick={() => comboDialog.current?.close()}>{t("cancel")}</button>
          <button type="submit" class="primary" disabled={!name || atLimit}>{t("save")}</button>
        </div>
      </form>
    </dialog>
    <input hidden ref={folder} type="file" multiple onChange={e => reviewFiles(e.currentTarget, false)} />
    <input hidden ref={archive} type="file" accept=".zip" onChange={e => reviewFiles(e.currentTarget, true)} />
    {review ? <div class="pm-review">
      <h3>{review.manifest.name} · {byline(review.manifest)}</h3>
      <p>{review.manifest.id} · {review.source}</p>
      <p>{review.manifest.description}</p>
      <code>SHA-256 · {review.digest}</code>
      {!!review.manifest.replaces?.length && <p>{label("ReplaceView")} · {review.manifest.replaces.join(", ")}</p>}
      {!!review.manifest.shortcuts?.length && <p>{t("shortcuts")} · {review.manifest.shortcuts.join(", ")}</p>}
      {entries.length ? <>
        {entries.map(([key, value]) => <p key={key}><b>{key}</b> · {value}</p>)}
        <label><input type="checkbox" checked={trust} onChange={e => authorize(e.currentTarget.checked)} />
          {label("Trust")}</label>
      </> : <p>{label("Resources")}</p>}
      <p>{label("Inactive")}</p>
    </div> : <>
      <div class="pm-bar">
        <label class="pm-combo"><Layers />{label("Profile")}
          <select aria-label={label("Profile")} value={match?.key ?? ""} onChange={e => selectCombination(e.currentTarget.value)}>
            <option disabled value="">{label("Custom")}</option>
            {combinations.map(c => <option key={c.key} value={c.key}>{c.name}</option>)}
          </select>
        </label>
        <button disabled={blocked || waiting} onClick={() => {
          rename("");
          setConfirmReplace(false);
          comboDialog.current?.showModal();
        }}><Plus />{label("New")}</button>
        {match?.key.startsWith("saved:") && <button class="icon" title={label("DeleteProfile")} onClick={() => {
          setSaved(saved.filter(s => s.name !== match.name));
          setProfile("");
        }}><Trash2 /></button>}
        <div class="grow" />
        <button disabled={waiting || changed} title={changed ? label("Dirty") : undefined} onClick={() => folder.current?.click()}>
          <FolderPlus />{label("Folder")}</button>
        <button disabled={waiting || changed} title={changed ? label("Dirty") : undefined} onClick={() => archive.current?.click()}>
          <Archive />{label("Zip")}</button>
      </div>
      <div class="pm-body">
        <div class="pm-list">
          <div class="pm-tools">
            <label><Search /><input type="search" aria-label={label("Find")} placeholder={label("Find")}
              value={filter} onInput={e => search(e.currentTarget.value)} /></label>
            <select aria-label={label("Categories")} value={category} onChange={e => select(e.currentTarget.value)}>
              <option value="">{label("Categories")}</option>
              {[...new Set(plugins.map(p => p.category))].map(c => <option value={c}>{nameOf(plugins.find(p => p.category === c)!, "category")}</option>)}
            </select>
          </div>
          <div class="pm-scroll">
            {Array.from(groups, ([group, members]) => {
              const groupIds = plugins.filter(p => p.group === group).map(p => p.id);
              const all = groupIds.every(id => effective[id]);
              return <section key={group}>
                <div class="pm-group"><b>{nameOf(members[0], "group")}</b><small>{members.length}</small>
                  <button aria-label={label("Toggle") + " · " + nameOf(members[0], "group")}
                    aria-pressed={all} onClick={() => toggle(groupIds, !all)}>
                    {all && <Check />}{label("All")}</button>
                </div>
                {members.map(p => <div key={p.id} class="pm-item" data-plugin={p.id}
                  data-current={current?.id === p.id} data-changed={diff.includes(p)}>
                  <button class="pm-pick" aria-pressed={current?.id === p.id} onClick={() => {
                    choose(p.id);
                    if (current?.id !== p.id) changeTab("Overview");
                  }}>
                    <PluginIcon plugin={p} />
                    <span>
                      <span class="pm-name">
                        <strong>{nameOf(p)}</strong>
                        <span class="pm-tag">{nameOf(p, "category")}</span>
                        <span class="pm-tag pm-origin">{label(p.digest ? "Local" : "BuiltIn")}</span>
                      </span>
                      <small>{byline(p)}</small>
                    </span>
                    {(errors[p.id] || warnings[p.id]) && <TriangleAlert class="pm-alert" />}
                  </button>
                  <button role="switch" aria-label={nameOf(p)} aria-checked={!!effective[p.id]}
                    onClick={() => toggle([p.id], !effective[p.id])}><span /></button>
                </div>)}
              </section>;
            })}
            {!groups.size && <p class="pm-empty">{label("None")}</p>}
          </div>
        </div>
        {current && <div class="pm-detail" key={current.id}>
          <div class="pm-heading">
            <PluginIcon plugin={current} />
            <div>
              <div class="pm-name">
                <h2>{nameOf(current)}</h2>
                <span class="pm-tag" data-enabled={!!effective[current.id]}>{label(effective[current.id] ? "Enabled" : "Disabled")}</span>
                {project && Object.hasOwn(draft, current.id) && <span class="pm-tag">{label("Override")}</span>}
              </div>
              <small>{byline(current)}</small>
            </div>
            {current.digest && !project && <button title={changed ? label("Dirty") : undefined} disabled={waiting || changed}
              onClick={() => { if (confirm(label("RemoveHint"))) void run(async () => {
                await post(route, { action: "uninstall", id: current.id, revision });
                location.reload();
              }); }}><Trash2 />{label("Remove")}</button>}
          </div>
          <nav class="pm-tabs">
            {["Overview", "Settings", "Dependencies"].map(key =>
              <button aria-pressed={tab === key} onClick={() => changeTab(key)}>{label(key)}</button>)}
          </nav>
          <div class="pm-pane" key={tab}>
            {warnings[current.id] && <p class="pm-warning">{warnings[current.id]}</p>}
            {tab === "Overview" && <Overview plugin={current} />}
            {tab === "Dependencies" && <Dependencies plugin={current} selected={selected} />}
            {tab === "Settings" && <Configuration plugin={current} project={project} settings={settings}
              global={catalog.globalSettings} update={setSettings} preferences={preferences} changed={changed} />}
            {tab !== "Dependencies" && runtime.commands.some(c => c.id === current.id) && <>
              <h3>{label("Commands")}</h3>
              {runtime.commands.filter(c => c.id === current.id).map(c => <button
                onClick={() => void run(async () => { await c.run(); })}>{c.title}</button>)}
            </>}
          </div>
        </div>}
      </div>
    </>}
    <footer>
      {problem && <p role="alert">{problem}</p>}
      {!review && <div class="pm-status" role="status">
        {!!missing.length && <p class="pm-warning">{label("Missing")} {missing.join(", ")}
          <button onClick={() => toggle(missing.filter(id => plugins.some(p => p.id === id)), true)}>{label("Restore")}</button>
        </p>}
        {runtime.issues.map(issue => <p class="pm-warning">{issue}</p>)}
        {Object.entries(errors).map(([id, error]) => <p class="pm-warning">{id} · {error}
          {unavailable.includes(id) && <button onClick={() => toggle([id], false)}>{label("Forget")}</button>}</p>)}
        {changed && <strong>{label("Pending")}</strong>}
        {diff.length > 0 ? diff.map(p => <span>{effective[p.id] ? "＋" : "−"} {nameOf(p)}</span>) :
          profile && match ? <span>{match.name} · {label("Same")}</span> : !changed && <span>{label("Saved")}</span>}
      </div>}
      {review && <div class="grow" />}
      <button onClick={dismiss} disabled={waiting}>{t("cancel")}</button>
      {review ? <button class="primary" disabled={waiting || (!!entries.length && !trust)}
        onClick={() => void run(install)}>{label(review.replacing ? "Replace" : "Install")}</button> :
        <button class="primary" disabled={waiting || blocked} onClick={save}>{label("Save")}</button>}
    </footer>
  </dialog>;
}
