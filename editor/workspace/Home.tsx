/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { ProjectData } from "@scenotion/ui";
import {
  ArrowDown,
  ArrowUp,
  Clock3,
  Ellipsis,
  Film,
  Folder,
  FolderOpen,
  FolderInput,
  FolderPlus,
  LayoutGrid,
  List,
  Plus,
  Search,
  X,
  PanelsTopLeft,
  ChevronRight,
  FolderTree,
  Archive,
  Pencil,
  History,
  Unlink,
  Copy,
  AlertTriangle,
} from "lucide-preact";
import { projectURL, type Catalog, type LibraryEntry as Item } from "../../src/narration/library";
import { getEditorLocale } from "../i18n";
import { t } from "../i18n/messages";
import { BASE } from "../narration/api";
import { lib, getCatalog, command, post } from "./libraryApi";
import {
  backup,
  HistoryDialog,
  Modal,
  PreferencesButton,
  NameDialog,
  importFolderEntry,
} from "./LibraryTools";
import "./home.css";

import { sampleProject } from "../../src/narration/sample";

const sample: Item = {
  id: "sample",
  name: sampleProject.name,
  entry: sampleProject.id,
  kind: "project",
  folder: "",
  modified: 0,
  width: sampleProject.width,
  height: sampleProject.height,
  fps: sampleProject.fps,
};
const coverUrl = (item: Item, key: string) => BASE + "/cover?project=" + item.id + "&v=" + key;

function useCovers(items: Item[]) {
  const [images, set] = useState<Record<string, string>>({});
  const key = (item: Item) => item.id + "@" + item.modified;
  const next = items.find(
    (i) => !i.problem && i.kind === "project" && !i.blank && !i.cover && !(key(i) in images),
  );
  useEffect(() => {
    if (!next) return;
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.title = next.name;
    frame.src =
      (next === sample
        ? "/src/projects/" + sampleProject.id + "?ui=" + getEditorLocale()
        : projectURL(next, getEditorLocale())) + "&cover=1";
    let done = false;
    const finish = (image: string) => {
      if (!done) set((prev) => ({ ...prev, [key(next)]: image }));
      done = true;
    };
    const receive = async (e: MessageEvent) => {
      if (
        e.origin !== location.origin ||
        e.source !== frame.contentWindow ||
        e.data?.type !== "cover"
      )
        return;
      const { image, revision } = e.data;
      if (!image || next === sample) return finish(image || "");
      try {
        const result = await post<{ cover: string }>("/cover?project=" + next.id, {
          image,
          revision,
        });
        finish(coverUrl(next, result.cover));
      } catch {
        finish(image);
      }
    };
    window.addEventListener("message", receive);
    const timer = setTimeout(() => finish(""), 45000);
    document.body.appendChild(frame);
    return () => {
      done = true;
      clearTimeout(timer);
      window.removeEventListener("message", receive);
      frame.remove();
    };
  }, [next?.id, next?.modified]);
  return (item: Item) => (item.cover ? coverUrl(item, item.cover) : images[key(item)]);
}

export function Home({
  theme,
  buttons,
  brand,
  projects,
}: {
  theme: string;
  buttons: ComponentChildren;
  brand: ComponentChildren;
  projects: ProjectData[];
}) {
  const [catalog, update] = useState<Catalog>();
  const [view, changeView] = useState(new URLSearchParams(location.search).get("group") || "all");
  const [search, query] = useState("");
  const [list, layout] = useState(localStorage.getItem("scenotion.view") === "list");
  const [size, resize] = useState(Number(localStorage.getItem("scenotion.tile")) || 266);
  const [sort, order] = useState("modified");
  const [reverse, flip] = useState(false);
  const [error, fail] = useState("");
  const [pending, busy] = useState(false);
  const [modal, show] = useState("");
  const [target, select] = useState<Item>();
  const items = catalog?.items ?? [];
  const groups = items.filter((i) => i.kind === "group");
  const all = items.filter((i) => i.kind === "project");
  const showSample =
    catalog &&
    !all.some((i) => i.entry === sample.entry) &&
    projects.some((p) => p.url.endsWith("/" + sampleProject.id));
  const group = groups.find((i) => i.id === view);
  const section = ["groups", "recent"].includes(view) ? view : "all";
  const members = group?.members || [];
  const visible = group
    ? members.map(
        (ref) =>
          all.find((p) => p.id === ref.id) ?? {
            ...ref,
            kind: "project" as const,
            modified: 0,
            problem: lib("missing"),
          },
      )
    : view === "recent"
      ? all.filter((i) => i.opened)
      : view === "groups"
        ? groups
        : showSample
          ? [...items, sample]
          : items;
  const results = visible
    .filter((i) => i.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort(
      (a, b) =>
        (reverse ? -1 : 1) *
        (sort === "name"
          ? a.name.localeCompare(b.name, getEditorLocale())
          : view === "recent"
            ? (b.opened ?? 0) - (a.opened ?? 0)
            : b.modified - a.modified),
    );
  const image = useCovers(results);
  const reload = async () => {
    update(await getCatalog());
  };
  useEffect(() => {
    void reload().catch((e) => fail(String(e)));
  }, []);
  const go = (next: string) => {
    changeView(next);
    query("");
    flip(false);
    order("modified");
  };
  const close = () => show("");
  const dialog = (type: string, item?: Item) => {
    select(item);
    show(type);
    fail("");
  };
  async function run(fn: () => Promise<void>, dismiss = true) {
    if (pending) return;
    busy(true);
    fail("");
    try {
      await fn();
      await reload();
      if (dismiss) close();
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      busy(false);
    }
  }
  const open = (item: Item) => {
    if (item.problem) {
      fail(lib("missing") + " · " + item.problem);
      return;
    }
    if (item.kind === "group") {
      go(item.id);
      close();
      return;
    }
    if (item === sample) {
      void run(async () => {
        location.href = projectURL(await command<Item>("tutorial"), getEditorLocale());
      });
    } else location.href = projectURL(item, getEditorLocale());
  };
  const membership = (groupId: string, member: string, include: boolean) =>
    command("membership", { id: groupId, member, include });
  const create = async (name: string, folder: string, sourceLanguage?: string) => {
    if (modal === "rename") await command("rename", { id: target!.id, name });
    else {
      const result = await command<Item>(modal, { name, folder, sourceLanguage });
      if (modal === "new" && group) await membership(group.id, result.id, true);
      open(result);
    }
    await reload();
    close();
  };
  const importFolder = () =>
    run(async () => {
      const result = await importFolderEntry(fail);
      if (!result) return;
      if (result.kind === "group") {
        go(result.id);
      } else if (group) await membership(group.id, result.id, true);
      else go("all");
    });
  const notice = error && (
    <div class="lib-error" role="alert">
      {error}
      <button class="icon" onClick={() => fail("")}>
        <X />
      </button>
    </div>
  );
  const nav = (id: string, label: string, icon: ComponentChildren) => (
    <button
      class="lib-nav"
      aria-label={label}
      aria-current={view === id ? "page" : undefined}
      onClick={() => go(id)}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
  const newButton = (
    <button class="primary" disabled={!catalog || pending} onClick={() => dialog("new")}>
      <Plus />
      {lib("new")}
    </button>
  );
  const currentTarget = items.find((i) => i.id === target?.id) ?? target;
  return (
    <div class="sn lib-home" data-theme={theme}>
      <aside>
        {brand}
        <nav>
          {nav("all", lib("all"), <PanelsTopLeft />)}
          {nav("recent", lib("recent"), <Clock3 />)}
          {nav("groups", lib("groups"), <FolderTree />)}
        </nav>
        <div class="lib-side-title">
          <span>{lib("groups")}</span>
          <button
            class="icon"
            aria-label={lib("group")}
            data-tip={lib("group") + " · " + lib("emptyGroups")}
            onClick={() => dialog("group")}
          >
            <Plus />
          </button>
        </div>
        <div class="lib-side-groups">{groups.map((g) => nav(g.id, g.name, <Folder />))}</div>
        <PreferencesButton text />
      </aside>
      <div class="lib-content">
        <header class="lib-top">
          <span>{lib("local")}</span>
          <ChevronRight />
          {group?.name ?? lib(section)}
          <div class="grow" />
          {buttons}
        </header>
        <div class="lib-body">
          <div class="lib-welcome">
            <h1>{group?.name ?? lib(section === "all" ? "welcome" : section)}</h1>
            <div class="row">
              {newButton}
              {group ? (
                <button data-tip={lib("references")} onClick={() => dialog("manage", group)}>
                  <FolderPlus />
                  {lib("manage")}
                </button>
              ) : (
                <button data-tip={lib("references")} onClick={() => dialog("group")}>
                  <FolderPlus />
                  {lib("group")}
                </button>
              )}
              <button disabled={pending} title={lib("importHint")} onClick={importFolder}>
                <FolderInput />
                {lib("import")}
              </button>
            </div>
          </div>
          {!modal && notice}
          <header class="lib-toolbar">
            <h2>
              {group ? lib("all") : lib("library")}
              <small>{results.length}</small>
            </h2>
            <div class="grow" />
            <div class="lib-search">
              <Search />
              <input
                type="search"
                placeholder={t("search")}
                value={search}
                onInput={(e) => query(e.currentTarget.value)}
              />
            </div>
            <select value={sort} onChange={(e) => order(e.currentTarget.value)}>
              <option value="modified">{lib(view === "recent" ? "recent" : "modified")}</option>
              <option value="name">{lib("name")}</option>
            </select>
            <button class="icon" title={lib(sort)} onClick={() => flip(!reverse)}>
              {reverse ? <ArrowUp /> : <ArrowDown />}
            </button>
            {!list && (
              <input
                type="range"
                min="190"
                max="380"
                title={lib("size")}
                value={size}
                onInput={(e) => {
                  resize(e.currentTarget.valueAsNumber);
                  localStorage.setItem("scenotion.tile", e.currentTarget.value);
                }}
              />
            )}
            {[false, true].map((v) => (
              <button
                class="icon"
                title={lib(v ? "list" : "grid")}
                aria-pressed={list === v}
                onClick={() => {
                  layout(v);
                  localStorage.setItem("scenotion.view", v ? "list" : "grid");
                }}
              >
                {v ? <List /> : <LayoutGrid />}
              </button>
            ))}
          </header>
          <div class={"lib-items " + (list ? "rows" : "tiles")} style={{ "--tile": size + "px" }}>
            {results.map((item) => {
              const isGroup = item.kind === "group";
              const src = image(item);
              return (
                <article
                  key={item.id}
                  class="lib-tile"
                >
                  <button
                    class="lib-open"
                    disabled={pending}
                    title={item === sample ? lib("sampleHint") : item.folder}
                    onClick={() => open(item)}
                  >
                    <div class={"lib-frame" + (isGroup ? " folder" : "")}>
                      {item.problem ? (
                        <AlertTriangle />
                      ) : isGroup ? (
                        <Folder />
                      ) : src ? (
                        <img src={src} alt={item.name} />
                      ) : (
                        <Film />
                      )}
                      {item === sample && <span>{lib("sample")}</span>}
                    </div>
                    <div class="lib-title">
                      <strong><bdi>{item.name}</bdi></strong>
                      <small dir={item.width && !item.problem && !isGroup && !item.blank ? "ltr" : undefined}>
                        {item.problem
                          ? lib("missing")
                          : isGroup
                            ? (item.members?.length ?? 0) + " " + lib("members")
                            : item.blank
                              ? lib("empty")
                              : item.width
                                ? item.width + " × " + item.height + "　" + item.fps + " fps"
                                : ""}
                      </small>
                    </div>
                    {!!item.modified && (
                      <time>{new Date(item.modified).toLocaleDateString(getEditorLocale())}</time>
                    )}
                  </button>
                  <button
                    class="icon lib-more"
                    title={lib("more")}
                    onClick={() => dialog("more", item)}
                  >
                    <Ellipsis />
                  </button>
                </article>
              );
            })}
          </div>
          {!results.length && (
            <div class="lib-empty">
              {pending || !catalog ? (
                lib("working")
              ) : search ? (
                lib("matches")
              ) : (
                <>
                  <FolderOpen />
                  <h2>{lib("none")}</h2>
                  <small>
                    {lib(group ? "emptyGroup" : view === "recent" ? "emptyRecent" : "emptyGroups")}
                  </small>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      {["new", "group", "rename"].includes(modal) && (
        <NameDialog
          modal={modal}
          initialName={target?.name}
          root={catalog?.preferences.root ?? ""}
          close={close}
          submit={create}
        />
      )}
      {modal === "more" && target && (
        <Modal title={target.name} close={close}>
          <div class="lib-actions">
            {!target.problem && (
              <button
                data-tip={target === sample ? lib("sampleHint") : target.folder}
                onClick={() => open(target)}
              >
                <FolderOpen />
                {lib(target === sample ? "migrate" : "open")}
              </button>
            )}
            {target !== sample && (
              <>
                {target.entry === sample.entry && (
                  <button disabled={pending} onClick={() => run(async () => {
                    open(await command<Item>("tutorial", { fresh: true }));
                  })}>
                    <Copy />
                    {lib("freshSample")}
                  </button>
                )}
                {!target.problem && (
                  <>
                    <button onClick={() => dialog("rename", target)}>
                      <Pencil />
                      {lib("rename")}
                    </button>
                    <button data-tip={lib("references")} onClick={() => dialog("manage", target)}>
                      <FolderPlus />
                      {lib(target.kind === "group" ? "manage" : "join")}
                    </button>
                    {target.kind === "project" && (
                      <>
                        <button onClick={() => dialog("history", target)}>
                          <History />
                          {lib("history")}
                        </button>
                        <button
                          data-tip={lib("backupHint")}
                          disabled={pending}
                          onClick={() => run(() => backup(target.id))}
                        >
                          <Archive />
                          {lib("backup")}
                        </button>
                      </>
                    )}
                    <button
                      data-tip={target.folder}
                      onClick={() => run(() => navigator.clipboard.writeText(target.folder))}
                    >
                      <Copy />
                      {lib("copyPath")}
                    </button>
                  </>
                )}
                {group && (
                  <button
                    onClick={() =>
                      run(async () => {
                        await membership(group.id, target.id, false);
                      })
                    }
                  >
                    <Unlink />
                    {lib("forget")} · {group.name}
                  </button>
                )}
                {!group && (
                  <button
                    onClick={() => {
                      if (confirm(lib("confirmForget")))
                        void run(async () => {
                          await command("forget", { id: target.id });
                        });
                    }}
                  >
                    <Unlink />
                    {lib("forget")}
                  </button>
                )}
              </>
            )}
          </div>
          {notice}
        </Modal>
      )}
      {modal === "manage" && currentTarget && (
        <Modal title={currentTarget.name} close={close}>
          <div class="lib-rows">
            {(currentTarget.kind === "group" ? all : groups).map((item) => {
              const [g, p] =
                currentTarget.kind === "group" ? [currentTarget, item] : [item, currentTarget];
              return (
                <label key={item.id} data-tip={item.folder + "\n" + lib("references")}>
                  {item.name}
                  <input
                    type="checkbox"
                    disabled={pending || !!item.problem}
                    checked={!!g.members?.some((m) => m.id === p.id)}
                    onChange={(e) => {
                      const include = e.currentTarget.checked;
                      void run(async () => {
                        await membership(g.id, p.id, include);
                      }, false);
                    }}
                  />
                </label>
              );
            })}
          </div>
          {currentTarget.kind === "project" && !groups.length && (
            <button data-tip={lib("references")} onClick={() => dialog("group")}>
              {lib("group")}
            </button>
          )}
          {currentTarget.kind === "group" && !all.length && <small>{lib("emptyGroup")}</small>}
          {notice}
          <footer>
            <button onClick={close}>{t("close")}</button>
          </footer>
        </Modal>
      )}
      {modal === "history" && target && <HistoryDialog id={target.id} close={close} />}
    </div>
  );
}
