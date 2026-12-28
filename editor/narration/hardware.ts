import { signal } from "@preact/signals";
import type { HardwareInfo } from "../../src/narration/codecs";
import { BASE, readJson } from "./api";
import { runtime } from "../plugins/state";

export const hardware = signal<{
  info?: HardwareInfo;
  status: "idle" | "loading" | "ready" | "error";
}>({ status: "idle" });

export async function loadHardware(refresh = false) {
  const { info, status } = hardware.peek();
  if (status === "loading" || (info && !refresh)) return;
  hardware.value = { info, status: "loading" };
  try {
    const query = new URLSearchParams();
    if (runtime.project) query.set("project", runtime.project);
    if (refresh) query.set("refresh", "1");
    const response = await fetch(BASE + "/hardware?" + query);
    hardware.value = { info: await readJson<HardwareInfo>(response), status: "ready" };
  } catch {
    hardware.value = { info, status: "error" };
  }
}
