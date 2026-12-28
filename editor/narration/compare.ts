import { computed, signal } from "@preact/signals";
import { alignTimelines } from "../../src/narration/comparison";
import { availableLanguages } from "../plugins/state";
import { locale, state } from "./session";

export type Pair = [string, string];
export const selectedPair = signal<Pair | undefined>(undefined);
export const linkEdits = signal(true);
export const temporarySolo = signal(false);
export const comparison = computed(() => {
  const data = state.value, pair = selectedPair.value;
  if (!pair || !data || !pair.includes(locale.value)) return;
  const languages = availableLanguages(data.script.settings);
  if (pair.every(tag => languages.includes(tag) && data.tracks[tag])) return pair;
});
export const peer = computed(() => comparison.value?.find(tag => tag !== locale.value));
export const independent = computed(() => !!peer.value && (!linkEdits.value || temporarySolo.value));
export function editScope() {
  return { tag: locale.peek(), other: peer.peek(), solo: independent.peek() };
}
export const align = computed(() => {
  const pair = comparison.value, data = state.value;
  return pair && data ? alignTimelines(data.tracks[pair[0]], data.tracks[pair[1]]) : undefined;
});
