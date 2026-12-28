/** @jsxImportSource preact */
import { useMemo, useRef, useState } from "preact/hooks";
import { ChevronLeft, ChevronRight, ImageOff } from "lucide-preact";
import { marked, type Token } from "marked";
import { dependencies, ids, type Plugin } from "../../src/plugins/catalog";
import { t } from "../i18n/messages";
import { runtime } from "./state";

export const label = (key: string) => t("plugin" + key);
export function nameOf(plugin: Plugin, field: "name" | "category" | "group" | "description" = "name") {
  const original = plugin[field] ?? "";
  return plugin.digest ? original : t("plugin:" + plugin.id + ":" + field, original);
}
const assets = import.meta.glob<string>("../../plugins/*/{icon*.svg,previews/*.png}", { eager: true, query: "?url", import: "default" });
const asset = (id: string, path: string) => assets["../../plugins/" + id.slice(10) + "/" + path];
const builtinKeys = Object.keys(ids) as (keyof typeof ids)[];
const caption = (name: string) => label("Shot_" + name.slice(9, -4).replaceAll("-", "_"));

function overviewOf(plugin: Plugin) {
  const key = plugin.digest ? undefined : builtinKeys.find(k => ids[k] === plugin.id);
  return { key, details: key ? label("About_" + key) : plugin.details };
}

export function matchesSearch(plugin: Plugin, query: string) {
  if (!query) return true;
  const { details } = overviewOf(plugin);
  return [nameOf(plugin), plugin.id, plugin.author, nameOf(plugin, "group"), nameOf(plugin, "category"),
    plugin.description && nameOf(plugin, "description"), details].some(field => field?.toLowerCase().includes(query));
}

function packageImage(digest: string, name: string) {
  return "/__scenotion/narration/plugins/image?" + new URLSearchParams({ digest, name });
}

export function PluginIcon({ plugin }: { plugin: Plugin }) {
  const fallback = "/plugins/logos/extension.svg";
  const logo = plugin.iconLight && runtime.providers.appearance?.theme === "light"
    ? plugin.iconLight : plugin.icon;
  const src = plugin.digest
    ? plugin.icon ? packageImage(plugin.digest, plugin.icon) : fallback
    : logo ? asset(plugin.id, logo) : fallback;
  return <img class="pm-glyph" src={src} alt="" draggable={false}
    onError={e => {
      if (e.currentTarget.getAttribute("src") !== fallback) e.currentTarget.src = fallback;
    }} />;
}

function https(src: string) {
  return /^https:\/\//i.test(src) && URL.canParse(src);
}
function Preview({ plugin, src, alt, move }: {
  plugin: Plugin; src: string; alt: string; move?: (step: number) => void;
}) {
  const [failed, fail] = useState<string>();
  const [expanded, expand] = useState(false);
  const zoom = useRef<HTMLDialogElement>(null);
  const url = https(src) ? src : plugin.digest
    ? packageImage(plugin.digest, src.replace(/^\.\//, ""))
    : asset(plugin.id, src);
  const unavailable = <span class="pm-placeholder"><ImageOff />{label("ImageError")}</span>;
  return <>
    {failed === url ? unavailable : <button class="pm-image" aria-label={label("Zoom") + " · " + alt} onClick={() => {
      expand(true);
      zoom.current!.showModal();
    }}>
      <img key={url} src={url} alt={alt} referrerPolicy="no-referrer" onError={() => fail(url)} />
    </button>}
    <dialog class="pm-zoom" ref={zoom} aria-label={alt} onClick={e => {
      if (e.target === e.currentTarget) zoom.current?.close();
    }}
      onCancel={e => e.stopPropagation()} onClose={() => expand(false)}>
      {expanded && <>
        <button class="pm-zoom-photo" aria-label={t("close")} onClick={() => zoom.current?.close()}>
          {failed === url ? unavailable : <img src={url} alt={alt} referrerPolicy="no-referrer" />}
        </button>
        {move && <div class="pm-zoom-controls">
          <button class="icon" aria-label={label("Previous")} onClick={() => move(-1)}><ChevronLeft class="flow-icon" /></button>
          <span aria-live="polite">{alt}</span>
          <button class="icon" aria-label={label("Next")} onClick={() => move(1)}><ChevronRight class="flow-icon" /></button>
        </div>}
      </>}
    </dialog>
  </>;
}

// Render only known Markdown elements. Untrusted HTML stays text.
function markdown(plugin: Plugin, tokens: Token[], depth = 0): preact.ComponentChildren {
  if (depth > 20) return null;
  const children = (items: Token[] = []) => markdown(plugin, items, depth + 1);
  return tokens.map(token => {
    switch (token.type) {
      case "space": return null;
      case "br": return <br />;
      case "hr": return <hr />;
      case "heading": return <h3>{children(token.tokens)}</h3>;
      case "paragraph": return <p>{children(token.tokens)}</p>;
      case "strong": return <strong>{children(token.tokens)}</strong>;
      case "em": return <em>{children(token.tokens)}</em>;
      case "del": return <del>{children(token.tokens)}</del>;
      case "blockquote": return <blockquote>{children(token.tokens)}</blockquote>;
      case "codespan": return <code>{token.text}</code>;
      case "code": return <pre><code>{token.text}</code></pre>;
      case "list": {
        const List = token.ordered ? "ol" : "ul";
        return <List>{token.items.map((item: { tokens: Token[] }) => <li>{children(item.tokens)}</li>)}</List>;
      }
      case "link": return https(token.href)
        ? <a href={token.href} target="_blank" rel="noopener noreferrer">{children(token.tokens)}</a>
        : children(token.tokens);
      case "image": return <Preview key={token.href} plugin={plugin} src={token.href} alt={token.text} />;
      case "text": return token.tokens ? children(token.tokens) : token.text;
      default: return token.raw;
    }
  });
}

export function Overview({ plugin }: { plugin: Plugin }) {
  const [index, set] = useState(0);
  const { key, details } = overviewOf(plugin);
  const previews = plugin.previews ?? [];
  const annotated = key && previews.length > 0;
  const alt = annotated ? caption(previews[index]) : nameOf(plugin) + " · " + (index + 1);
  const move = (step: number) => set(i => (i + step + previews.length) % previews.length);
  const content = useMemo(() => {
    if (!details) return null;
    try { return markdown(plugin, marked.lexer(details)); }
    catch { return details; }
  }, [plugin, details]);
  return <div class="pm-overview">
    {plugin.description && <p class="pm-summary">{nameOf(plugin, "description")}</p>}
    {!!previews.length && <figure onKeyDown={e => {
      if (previews.length < 2 || (e.key !== "ArrowRight" && e.key !== "ArrowLeft")) return;
      e.stopPropagation();
      e.preventDefault();
      move(e.key === (document.dir === "rtl" ? "ArrowLeft" : "ArrowRight") ? 1 : -1);
    }}>
      <Preview plugin={plugin} src={previews[index]} alt={alt} move={previews.length > 1 ? move : undefined} />
      {previews.length > 1 && <figcaption>
        <button class="icon" aria-label={label("Previous")} onClick={() => move(-1)}><ChevronLeft class="flow-icon" /></button>
        <span aria-live="polite" aria-atomic="true">{index + 1} / {previews.length}</span>
        <button class="icon" aria-label={label("Next")} onClick={() => move(1)}><ChevronRight class="flow-icon" /></button>
      </figcaption>}
    </figure>}
    {annotated && <div class="pm-caption">
      <span aria-live="polite">{alt}</span>
      {previews.length > 1 && previews.map((src, i) =>
        <button key={src} aria-label={caption(src)} title={caption(src)} aria-pressed={i === index} onClick={() => set(i)} />)}
    </div>}
    {content}
    {!details && !plugin.description && <p>{label("NoDescription")}</p>}
  </div>;
}

export function Dependencies({ plugin, selected }: { plugin: Plugin; selected: Plugin[] }) {
  const deps = dependencies(plugin, selected);
  return <dl class="pm-deps">
    <dt>ID</dt><dd>{plugin.id}</dd>
    <dt>Scenotion API</dt><dd>{plugin.api}</dd>
    {Object.entries(deps).map(([id, version]) => <><dt>{label("Requires")}</dt><dd>{id} {version}</dd></>)}
    {!Object.keys(deps).length && <><dt>{label("Requires")}</dt><dd>{label("Independent")}</dd></>}
    {Object.entries(plugin.optional ?? {}).map(([id, version]) => <><dt>{label("Optional")}</dt><dd>{id} {version}</dd></>)}
    {plugin.conflicts?.map(id => <><dt>{label("Conflicts")}</dt><dd>{id}</dd></>)}
    {plugin.provides?.map(kind => <><dt>{label("Provides")}</dt><dd>{kind}</dd></>)}
    {plugin.replaces?.map(slot => <><dt>{label("ReplaceView")}</dt><dd>{slot}</dd></>)}
    {plugin.shortcuts?.map(key => <><dt>{t("shortcuts")}</dt><dd>{key}</dd></>)}
    {plugin.digest && <><dt>SHA-256</dt><dd>{plugin.digest}</dd></>}
  </dl>;
}
