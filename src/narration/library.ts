import type { CodecSettings } from "./codecs";

export interface Preferences {
  root: string;
  autoMinutes: number;
  keep: number;
  cacheMB: number;
  codecs: CodecSettings;
}

export interface Reference {
  id: string;
  name: string;
  folder: string;
}
export interface LibraryEntry extends Reference {
  kind: "project" | "group";
  modified: number;
  opened?: number;
  members?: Reference[];
  problem?: string;
  entry?: import("./sample").ProjectEntry;
  width?: number;
  height?: number;
  fps?: number;
  cover?: string;
  blank?: boolean;
}
export interface Catalog {
  items: LibraryEntry[];
  preferences: Preferences;
}
export interface Checkpoint {
  file: string;
  name: string;
  time: number;
  kind: "manual" | "auto" | "restore" | "upgrade";
}
export const projectURL = (item: Pick<LibraryEntry, "entry" | "id">, ui: string) =>
  "/src/projects/" +
  (item.entry ?? "footage") +
  "?" +
  new URLSearchParams({ library: item.id, ui });
