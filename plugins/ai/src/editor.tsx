/** @jsxImportSource preact */
import { useEffect, useRef, useState } from "preact/hooks";
import { signal } from "@preact/signals";
import { BellRing, X } from "lucide-preact";
import { t } from "../../../editor/i18n/messages";

type Pending = { id: string; tool: string; project?: string; projectName?: string; args: unknown; expires: number };

function Connection() {
  const [config, set] = useState("");
  const [notice, notify] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/__scenotion/narration/ai/connection", { method: "POST", headers: { "Content-Type": "application/json" },
      signal: controller.signal, body: "{}" }).then(async response => {
      if (!response.ok) throw Error(await response.text());
      set(JSON.stringify(await response.json(), null, 2));
    }).catch(error => { if (!controller.signal.aborted) notify(String(error)); });
    return () => controller.abort();
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(config);
      notify(t("aiCopiedConfig"));
    } catch {
      notify(t("aiManualCopy"));
    }
  }
  return <>
    <h3>MCP · stdio</h3>
    <p>{t("aiConnect")}</p>
    <button type="button" disabled={!config} onClick={copy}>{t("aiCopyConfig")}</button>
    <span role="status">{notice}</span>
    <pre data-mcp-config>{config}</pre>
  </>;
}

const queue = signal<Pending[]>([]);
const error = signal("");
const deciding = signal(false);
let subscribers = 0;
let timer: number;
let poll: AbortController | undefined;

async function refresh(decision?: { id: string; allow: boolean }) {
  if (deciding.peek() || (poll && !decision)) return;
  const controller = new AbortController();
  if (decision) {
    deciding.value = true;
    poll?.abort();
  } else poll = controller;
  try {
    const response = await fetch("/__scenotion/narration/ai/approvals", {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
      body: JSON.stringify(decision ?? { known: queue.peek().map(item => item.id) }),
    });
    const data = await response.json();
    if (controller.signal.aborted) return;
    if (!response.ok) throw Error(data.error);
    if (data) queue.value = data;
    error.value = "";
  } catch (e) {
    if (!controller.signal.aborted) error.value = String(e);
  } finally {
    if (poll === controller) poll = undefined;
    if (decision) deciding.value = false;
  }
}

function useRequests() {
  useEffect(() => {
    if (++subscribers === 1) {
      void refresh();
      timer = window.setInterval(() => void refresh(), 2000);
    }
    return () => {
      if (--subscribers === 0) {
        clearInterval(timer);
        poll?.abort();
        poll = undefined;
      }
    };
  }, []);
  return queue.value;
}

function Approvals({ settings = true }: { settings?: boolean }) {
  const items = useRequests();
  const problem = error.value;
  const busy = deciding.value;
  return <section class="pm-ai">
    <h3>{t("aiRequests")} · {items.length}</h3>
    {problem && <p role="alert">{problem}</p>}
    {!problem && !items.length && <p>{t("aiEmpty")}</p>}
    {items.map(item => <article key={item.id}>
      <strong>{item.tool} · <bdi>{item.projectName ?? item.project ?? t("pluginGlobal")}</bdi></strong>
      {item.projectName && item.project && <small>{item.project}</small>}
      <small>{item.id} · {t("aiExpiry")} {new Date(item.expires).toLocaleTimeString()}</small>
      <details><summary>{t("aiArguments")}</summary><pre>{JSON.stringify(item.args, null, 2)}</pre></details>
      <button type="button" disabled={busy} onClick={() => refresh({ id: item.id, allow: false })}>{t("aiDecline")}</button>
      <button type="button" class="primary" disabled={busy} onClick={() => refresh({ id: item.id, allow: true })}>{t("aiAllow")}</button>
    </article>)}
    {settings && <Connection />}
  </section>;
}

function RequestButton() {
  const items = useRequests();
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  const latest = items.at(-1);
  const label = "MCP · " + t("aiRequests") + " · " + items.length;
  useEffect(() => {
    if (open) {
      dialog.current?.showModal();
      void refresh();
    }
  }, [open]);
  return <>
    <button type="button" class="mcp-button" data-pending={!!latest} title={label} aria-label={label}
      aria-haspopup="dialog" onClick={() => setOpen(true)}>
      MCP{latest ? <b>{items.length}</b> : error.value && " !"}
    </button>
    {latest && !open && latest.id !== seen && <div role="status" class="mcp-notice">
      <BellRing />
      <div><strong>MCP · {t("aiRequests")} ({items.length})</strong>
        <small>{latest.tool} · {latest.id.slice(0, 8)}</small>
        {latest.projectName && <small><bdi>{latest.projectName}</bdi></small>}
      </div>
      <button type="button" class="primary" onClick={() => setOpen(true)}>{t("aiReview")}</button>
      <button type="button" class="icon" aria-label={t("close")} onClick={() => setSeen(latest.id)}><X /></button>
    </div>}
    {open && <dialog class="mcp-dialog" aria-label={label} ref={dialog} onClose={() => { setSeen(latest?.id); setOpen(false); }}>
      <header><strong>MCP</strong><button type="button" class="icon" aria-label={t("close")} onClick={() => dialog.current?.close()}><X /></button></header>
      <Approvals settings={false} />
    </dialog>}
  </>;
}

export default function activate() { return { Approvals, RequestButton }; }
