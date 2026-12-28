import { computed, signal } from "@preact/signals";
import type { Storyboard } from "../../../../src/narration/storyboard";
import { t } from "../../../../editor/i18n/messages";
import { edit, queueInspectorEdit, refresh, state } from "../../../../editor/narration/studio";
import { RequestError } from "../../../../editor/narration/api";

const key = Symbol("storyboard");
export const newShotId = () => "shot-" + crypto.randomUUID();
const empty: Storyboard = { shots: [] };
const pending = signal<{ base?: Storyboard; value: Storyboard } | undefined>(undefined);
export const saveFailed = signal(false);
export const board = computed(() => pending.value?.value ?? state.value?.script.storyboard ?? empty);
export const dirty = computed(() => !!pending.value);

function guard(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}

export function discard() {
  pending.value = undefined;
  saveFailed.value = false;
  window.removeEventListener("beforeunload", guard);
}

// Keep pending text alive across tab changes and during a slow save. Never replace
// a newer board written by an external client with a stale local snapshot.
async function save() {
  const writing = pending.peek();
  if (!writing) return;
  try {
    await edit(script => {
      if (JSON.stringify(script.storyboard) !== JSON.stringify(writing.base)) throw Error(t("sbConflict"));
      script.storyboard = writing.value;
    });
    if (pending.peek() === writing) discard();
    else if (pending.peek()) pending.peek()!.base = state.peek()!.script.storyboard;
  } catch (reason) {
    saveFailed.value = true;
    if (reason instanceof RequestError && reason.status === 409) await refresh();
    throw reason;
  }
}

export function change(update: (draft: Storyboard) => void) {
  const value = structuredClone(board.peek());
  update(value);
  const before = pending.peek();
  pending.value = { value, base: before ? before.base : state.peek()!.script.storyboard };
  window.addEventListener("beforeunload", guard);
  queueInspectorEdit(key, save);
}

export function retry() {
  if (pending.peek()) queueInspectorEdit(key, save);
}
