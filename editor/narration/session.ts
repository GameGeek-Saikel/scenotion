import { signal } from "@preact/signals";
import type { Studio } from "../../src/narration/timeline";
import { getVideoLocale } from "../i18n";

export const state = signal<Studio | null>(null);
export const locale = signal(getVideoLocale());
