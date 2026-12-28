/** @jsxImportSource preact */
import { Maximize, Minimize } from "lucide-preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../i18n/messages";
import { error } from "../narration/studio";

export function FullscreenButton({ workspace = false }: { workspace?: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  const [full, setFull] = useState(false);
  const target = () => workspace ? document.documentElement : button.current?.closest("[data-dock-pane]");
  useLayoutEffect(() => {
    const update = () => setFull(!!document.fullscreenElement && (workspace || document.fullscreenElement === target()));
    update();
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, [workspace]);
  const label = t(full ? "barExit" : workspace ? "barFull" : "fullscreen");
  async function toggle() {
    try {
      if (full) await document.exitFullscreen();
      else await target()?.requestFullscreen();
    } catch {
      error.value = t(document.fullscreenEnabled ? "fullscreenFailed" : "fullscreenUnavailable");
    }
  }
  return <button type="button" ref={button} onClick={toggle} aria-label={label}
    role={workspace ? "menuitem" : undefined} class={workspace ? undefined : "icon preview-fullscreen"}
    title={workspace ? undefined : label}>
    {full ? <Minimize /> : <Maximize />}
    {workspace && label}
  </button>;
}
