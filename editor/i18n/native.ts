import { options, type VNode } from "preact";
import { getEditorLocale } from "./locale";
import { nativeMessages } from "./native.generated";

export function translateUiString(value: string): string {
  const labels = nativeMessages[getEditorLocale()];
  if (!labels) return value;
  const exact = Object.hasOwn(labels, value) ? labels[value] : undefined;
  if (exact !== undefined) return exact;

  const trimmed = value.trim();
  if (trimmed !== value && Object.hasOwn(labels, trimmed)) {
    return value.replace(trimmed, () => labels[trimmed]);
  }

  const consoleMatch = /^Console \((\d+)\)$/.exec(value);
  if (consoleMatch) return labels["Console ({$count})"]?.replace("{$count}", consoleMatch[1]) ?? value;

  if (value.startsWith("Elapsed: ")) return labels["Elapsed: {$time}"]?.replace("{$time}", () => value.slice(9)) ?? value;
  if (value.startsWith("ETA: ")) return labels["ETA: {$time}"]?.replace("{$time}", () => value.slice(5)) ?? value;

  return value;
}

const ATTRS = [
  "title",
  "placeholder",
  "aria-label",
  "alt",
  "label",
  "text",
  "titleOn",
  "titleOff",
  "frameTitle",
] as const;

function translateChildren(value: unknown): unknown {
  if (typeof value === "string") return translateUiString(value);
  if (Array.isArray(value)) return value.map(translateChildren);
  return value;
}

function translateVNode(vnode: VNode): void {
  const props = vnode.props as Record<string, unknown> | null;
  if (!props || typeof props !== "object") return;
  if ("children" in props) {
    props.children = translateChildren(props.children);
  }
  for (const key of ATTRS) {
    if (typeof props[key] === "string") {
      props[key] = translateUiString(props[key] as string);
    }
  }
  if (props.value === "PAUSED") {
    props.value = translateUiString("PAUSED");
  }
}

let installed = false;

export function installUiTranslation(): void {
  if (installed) return;
  installed = true;
  if (!nativeMessages[getEditorLocale()]) return;

  const previous = options.vnode;
  options.vnode = (vnode: VNode) => {
    previous?.(vnode);
    translateVNode(vnode);
  };
}
