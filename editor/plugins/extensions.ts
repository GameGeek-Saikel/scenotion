import { Fragment, h, type ComponentType, type ComponentChildren } from "preact";
import { signal } from "@preact/signals";
import type { EditorPageIcon, EditorPageOptions } from "../../src/plugins/sdk";
import { useErrorBoundary } from "preact/hooks";
import { chord, type CommandHandler, type EditorHost, type InputHandler, type Slot, type View } from "../../src/plugins/extensions";

type Shortcut = { title: string; run(): void | Promise<void> };
export type Hooks = {
  id: string;
  failed?: boolean;
  pages: Map<string, EditorPageOptions & { title: string; icon: EditorPageIcon; component: ComponentType }>;
  views: Map<Slot, { component: View; replace: boolean }>;
  shortcuts: Map<string, Shortcut>;
  inputs: InputHandler[];
  commands: CommandHandler[];
};
export const extensions: Hooks[] = [];
export const activeEditorPage = signal("video");
export const createHooks = (id: string): Hooks => ({
  id, pages: new Map(), views: new Map(), shortcuts: new Map(), inputs: [], commands: [],
});

let host: EditorHost | undefined;
export function setEditorHost(value: EditorHost) { host = value; }
export function editorHost() {
  if (!host) throw Error("The editor host is available after the project mounts");
  return host;
}

// A broken component should leave the original controls and recovery path usable.
function Guard({ owner, fallback, children }: {
  owner: Hooks;
  fallback: ComponentChildren;
  children?: ComponentChildren;
}) {
  const [error] = useErrorBoundary(reason => {
    owner.failed = true;
    report(owner.id, reason);
  });
  return h(Fragment, null, error || owner.failed ? fallback : children);
}

export function editorPages() {
  return extensions.filter(owner => !owner.failed).flatMap(owner =>
    Array.from(owner.pages, ([id, { title, icon, component, position, tools, panels }]) => {
      const key = owner.id + "/" + id;
      const render = (view: ComponentType) => h(Guard, { key, owner, fallback: null }, h(view, {}));
      return {
        id: key, title, icon, beforeVideo: position === "beforeVideo",
        render: () => render(component),
        tools: tools && (() => render(tools)),
        panels: panels && (() => render(panels)),
      };
    }));
}

export function view(slot: Slot, content: ComponentChildren): ComponentChildren {
  if (!extensions.length) return content;
  // Establish the base first, then wrap in dependency order.
  for (const replace of [true, false]) {
    for (const owner of extensions) {
      const entry = owner.views.get(slot);
      if (!entry || entry.replace !== replace || owner.failed) continue;
      const node = replace ? h(entry.component, { slot }) : h(entry.component, { slot }, content);
      content = h(Guard, { owner, fallback: content, key: owner.id + "/" + slot }, node);
    }
  }
  return content;
}

function report(id: string, error: unknown) {
  window.dispatchEvent(new CustomEvent("scenotion:plugin-error", { detail: id + " · " + String(error) }));
}

export function runCommand(command: string, fallback: () => void) {
  let run = fallback;
  for (const hooks of extensions) for (const handler of hooks.commands) {
    if (hooks.failed) continue;
    const next = run;
    run = () => {
      let called = false;
      try {
        handler(command, () => {
          if (called) throw Error("Command continuation already called");
          called = true;
          next();
        });
      } catch (error) { report(hooks.id, error); }
    };
  }
  run();
}

export function installInput() {
  const handlers = extensions.filter(h => h.inputs.length || h.shortcuts.size).reverse();
  if (!handlers.length) return;
  // Avoid non-passive pointer and wheel listeners for keyboard-only plugins.
  const events = handlers.some(h => h.inputs.length)
    ? ["keydown", "keyup", "pointerdown", "pointermove", "pointerup", "pointercancel", "wheel", "dragover", "drop"]
    : ["keydown"];
  function capture(event: Event) {
    if (event.defaultPrevented) return;
    const key = event instanceof KeyboardEvent && event.type === "keydown" && !event.isComposing &&
      !(event.target as Element)?.closest?.("input,textarea,select,dialog,[contenteditable]") &&
      !document.querySelector("dialog[open], .dropdown:popover-open") ? chord(event) : "";
    for (const hooks of handlers) {
      if (hooks.failed) continue;
      try {
        const consumed = hooks.inputs.some(fn => fn(event as Parameters<InputHandler>[0]) === true);
        const shortcut = key && hooks.shortcuts.get(key);
        if (!consumed && !shortcut) continue;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!consumed && shortcut && !(event as KeyboardEvent).repeat)
          void Promise.resolve(shortcut.run()).catch(e => report(hooks.id, e));
        break;
      } catch (error) { report(hooks.id, error); }
    }
  }
  const controller = new AbortController();
  for (const event of events)
    window.addEventListener(event, capture, { capture: true, passive: false, signal: controller.signal });
  return () => controller.abort();
}
