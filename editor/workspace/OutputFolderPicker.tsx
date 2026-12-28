/** @jsxImportSource preact */
import { useEffect, useRef, useState } from "preact/hooks";
import { FolderOpen, X } from "lucide-preact";
import { getEditorLocale } from "../i18n";
import { t } from "../i18n/messages";
import { BASE, readJson } from "../narration/api";

export function OutputFolderPicker({
  project,
  folder,
  onSelect,
  onFailure,
}: {
  project?: string;
  folder: string;
  onSelect: (folder: string) => void;
  onFailure: (message: string) => void;
}) {
  const active = useRef<AbortController | undefined>(undefined);
  const [pending, setPending] = useState(false);
  useEffect(() => () => active.current?.abort(), []);

  async function browse() {
    if (active.current) {
      active.current.abort();
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    try {
      const query = project ? "?project=" + encodeURIComponent(project) : "";
      const result = await readJson<{ folder: string }>(await fetch(BASE + "/folder" + query, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder, uiLocale: getEditorLocale() }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(125000)]),
      }));
      if (result.folder && !controller.signal.aborted) onSelect(result.folder);
    } catch {
      if (!controller.signal.aborted) onFailure(t("dl_folder_openError"));
    } finally {
      active.current = undefined;
      setPending(false);
    }
  }

  return (
    <button class="icon" type="button" title={t(pending ? "cancel" : "dl_choose")} onClick={browse}>
      {pending ? <X /> : <FolderOpen />}
    </button>
  );
}
