import type { ComponentChildren, ComponentType } from "preact";
import type { Player } from "@motion-canvas/core";
import type { NarrationScript } from "../narration/model";
import type { Studio } from "../narration/timeline";

export const slots = [
  "home", "workspace", "appbar", "materials", "preview", "inspector",
  "timeline", "delivery", "editTools", "transport", "paneHeader", "effects",
] as const;
export type Slot = typeof slots[number];
export type View = ComponentType<{ children?: ComponentChildren; slot: Slot }>;
export type Input = KeyboardEvent | PointerEvent | WheelEvent | DragEvent;
export type InputHandler = (event: Input) => boolean | void;
export type CommandHandler = (command: string, next: () => void) => void;
export type EditorHost = {
  PreviewStage: ComponentType;
  PluginButton: ComponentType<{ onOpen?: () => void }>;
  readonly player: Player;
  current(): Studio | null;
  edit(change: (script: NarrationScript) => void): Promise<void>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  save(): Promise<void>;
  language(locale: string): void;
};
export type FramePhase = "beforeColor" | "afterColor" | "afterCaptions";

export const shortcutPattern = /^(?:Mod\+)?(?:Alt\+)?(?:Shift\+)?(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-2])|Space|Home|End|Arrow(?:Left|Right|Up|Down)|Delete|Backspace|Enter|Escape|BracketLeft|BracketRight|Equal|Minus|Slash|Backslash)$/;

export function chord(e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "code">) {
  return (e.ctrlKey || e.metaKey ? "Mod+" : "") + (e.altKey ? "Alt+" : "") +
    (e.shiftKey ? "Shift+" : "") + e.code;
}
