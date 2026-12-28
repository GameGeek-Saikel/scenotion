import { useScene } from "@motion-canvas/core";

export function presetTitle(fallback: () => string) {
  const title = useScene().variables.get("title", "");
  return () => title().trim() || fallback();
}
