/** @jsxImportSource preact */
import { actionFor, keyLabel, shortcutTitle } from "../../../../editor/workspace/keymap";
import { DockCard } from "../../../../editor/workspace/Dock";
import { GradeHeader } from "./Panels";
import { ArrowLeft, ArrowRight, Ellipsis, ClipboardPaste, Copy, Plus, Power, LockKeyhole, LockKeyholeOpen, RotateCcw, Trash2, Workflow } from "lucide-preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { maxNodes, type ColorNode } from "../../../../src/narration/grading";
import { useApplication } from "@scenotion/ui";
import { t } from "../../../../editor/i18n/messages";
import { Icon, Slider, type ToolProps } from "./controls";

export function Nodes({ nodes, index, select, replace, patch, node, copy, paste, copied, timeline, setTimeline, disabled }: ToolProps & {
  nodes: ColorNode[]; index: number; select(i: number): void;
  replace(next: ColorNode[], selection: number): void;
  copy(): void; paste(): void; copied: boolean;
  timeline: boolean; setTimeline(active: boolean): void; disabled: boolean;
}) {
  const { player } = useApplication();
  const menu = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLInputElement>(null);
  const protectedNode = disabled || !!node.locked;
  const canPaste = copied && !disabled && !nodes.some(n => n.locked);
  const full = disabled || nodes.length >= maxNodes;
  const graph = useRef<HTMLDivElement>(null);
  const [from, drag] = useState(-1);
  useLayoutEffect(() => {
    graph.current?.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [index, nodes.length]);
  function move(src: number, to: number) {
    if (disabled || src < 0 || to < 0 || to >= nodes.length || to === src ||
        nodes.slice(Math.min(src, to), Math.max(src, to) + 1).some(n => n.locked)) return;
    const next = nodes.slice();
    next.splice(to, 0, ...next.splice(src, 1));
    replace(next, to);
  }
  function insert(at: number, item: ColorNode = {}) {
    replace([...nodes.slice(0, at), item, ...nodes.slice(at)], at);
  }
  function toggleLock() {
    const next = { ...node };
    if (next.locked) delete next.locked;
    else next.locked = true;
    replace(nodes.map((n, i) => i === index ? next : n), index);
  }
  function rename() {
    label.current?.focus();
    label.current?.select();
  }
  function reset() { replace(nodes.map((n, i) => i === index ? {} : n), index); }
  function remove() { replace(nodes.filter((_, i) => i !== index), Math.max(0, index - 1)); }
  const bypass = () => patch({ disabled: !node.disabled });
  const commands = [
    { id: "rename", title: t("cgRename"), key: "cgRename" as const, disabled: protectedNode, run: rename },
    { id: "lock", title: t(node.locked ? "cgUnlock" : "cgLock"), disabled, run: toggleLock },
    { id: "bypass", title: t(node.disabled ? "cgEnable" : "cgDisable"), key: "cgDisable" as const, disabled: protectedNode, run: bypass },
    { id: "after", title: t("cgSerial"), key: "cgSerial" as const, disabled: full, run: () => insert(index + 1) },
    { id: "before", title: t("cgBeforeNode"), key: "cgBeforeNode" as const, disabled: full, run: () => insert(index) },
    { id: "duplicate", title: t("cgDuplicate"), disabled: full, run: () => insert(index + 1, structuredClone(node)) },
    { id: "copy", title: t("cgCopy"), disabled: false, run: copy },
    { id: "paste", title: t("cgPaste"), disabled: !canPaste, run: paste },
    { id: "reset", title: t("cgResetNode"), disabled: protectedNode, run: reset },
    { id: "remove", title: t("cgRemoveNode"), key: "cgRemoveNode" as const, disabled: protectedNode || nodes.length <= 1, run: remove },
  ];
  const latest = useRef(commands);
  latest.current = commands;
  useEffect(() => {
    function keys(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing ||
          document.querySelector("dialog[open], [popover]:popover-open") ||
          (event.target as HTMLElement).closest('input:not([type=range]),select,textarea,[contenteditable]')) return;
      const shortcut = actionFor(event, "grading");
      if (!shortcut) return;
      const command = latest.current.find(c => c.key === shortcut);
      if (!command) return;
      event.preventDefault();
      if (!event.repeat && !command.disabled) command.run();
    }
    window.addEventListener("keydown", keys, true);
    return () => window.removeEventListener("keydown", keys, true);
  }, []);
  function showMenu(i: number, x: number, y: number) {
    player.togglePlayback(false);
    select(i);
    const popup = menu.current!;
    if (!popup.matches(":popover-open")) popup.showPopover();
    popup.style.left = Math.max(5, Math.min(x, window.innerWidth - popup.offsetWidth - 5)) + "px";
    popup.style.top = Math.max(5, Math.min(y, window.innerHeight - popup.offsetHeight - 5)) + "px";
    requestAnimationFrame(() => {
      if (popup.matches(":popover-open")) popup.querySelector<HTMLButtonElement>("button:enabled")?.focus();
    });
  }
  return <DockCard name="nodes" class="card cg-nodes">
    <GradeHeader name="nodes">
      <Workflow /><strong>{t("cgNodes")}</strong>
      <span class="grow" />
      <button name="clip" aria-pressed={!timeline} onClick={() => setTimeline(false)}>{t("cgClip")}</button>
      <button name="timeline" aria-pressed={timeline} onClick={() => setTimeline(true)}>{t("cgTimeline")}</button>
      <button class="icon" name="node-actions" aria-label={t("lib_more")} title={t("lib_more")} aria-haspopup="menu"
        onClick={e => {
          const box = e.currentTarget.getBoundingClientRect();
          showMenu(index, box.right, box.bottom + 4);
        }}><Ellipsis /></button>
    </GradeHeader>
    <div class="cg-chain" ref={graph}>
      <div class="cg-path">
        <i />
        {nodes.map((item, i) => <button key={i} type="button" name={"node-" + i}
          onDblClick={() => { if (!item.locked && !disabled) rename(); }}
          data-locked={!!item.locked} draggable={!disabled && !item.locked} onDragStart={e => { drag(i); e.dataTransfer!.effectAllowed = "move"; }}
          onDragEnd={() => drag(-1)}
          onDragOver={e => { if (from >= 0) e.preventDefault(); }}
          onDrop={e => { e.preventDefault(); move(from, i); drag(-1); }}
          onClick={() => select(i)} aria-pressed={index === i}
          title={item.name || t("cgNode") + " " + (i + 1)} data-off={!!item.disabled}>
          <canvas width={128} height={72} data-node={i} />
          <span><b>{String(i + 1).padStart(2, "0")}</b>
            {item.locked && <LockKeyhole />}{item.disabled && <Power />}{item.name || (item.look ? "LUT" : t("cgNode"))}
          </span>
        </button>)}
        <i />
      </div>
    </div>
    <div class="cg-node-menu" role="menu" popover="auto" ref={menu} onKeyDown={e => {
      if (!["ArrowDown", "ArrowUp", "Home", "End", "Space", "Enter"].includes(e.code)) return;
      e.preventDefault();
      const options = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
      const at = options.findIndex(b => b === document.activeElement);
      if (e.code === "Space" || e.code === "Enter") options[at]?.click();
      else options[e.code === "Home" ? 0 : e.code === "End" ? options.length - 1 :
        (at + (e.code === "ArrowUp" ? -1 : 1) + options.length) % options.length]?.focus();
    }}>
      {commands.map(c => <button role="menuitem" name={"menu-" + c.id} disabled={c.disabled}
        onClick={() => { menu.current?.hidePopover(); c.run(); }}>
        {c.title}{c.key && <kbd>{keyLabel(c.key)}</kbd>}</button>)}
    </div>
    <fieldset class="cg-node-controls" disabled={disabled}>
      <div class="cg-row">
        <Icon name="bypassNode" label={shortcutTitle(t(node.disabled ? "cgEnable" : "cgDisable"), "cgDisable")} active={!node.disabled}
          disabled={protectedNode} onClick={bypass}><Power /></Icon>
        <Icon name="lockNode" label={t(node.locked ? "cgUnlock" : "cgLock")} active={!!node.locked}
          onClick={toggleLock}>{node.locked ? <LockKeyhole /> : <LockKeyholeOpen />}</Icon>
        <input ref={label} disabled={protectedNode} key={index + "/" + (node.name ?? "")} type="text" name="nodeName"
          aria-label={t("cgName")} placeholder={t("cgNode") + " " + (index + 1)} maxLength={64}
          defaultValue={node.name || ""}
          onKeyDown={e => {
            if (e.key === "Escape") e.currentTarget.value = node.name || "";
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
          onBlur={e => {
            const name = e.currentTarget.value.trim();
            if (name !== (node.name ?? "")) patch({ name: name || undefined });
          }} />
        <Icon label={t("cgCopy")} name="copyGrade" onClick={copy}><Copy /></Icon>
        <Icon label={t("cgPaste")} name="pasteGrade" onClick={paste} disabled={!canPaste}><ClipboardPaste /></Icon>
      </div>
      <fieldset disabled={!!node.locked}><Slider name="mix" label={t("cgMix")} min={0} max={100} value={node.mix ?? 100}
        change={(mix, preview) => patch({ mix }, preview)} /></fieldset>
      <div class="cg-row">
        <button name="addNode" disabled={full} title={shortcutTitle(t("cgSerial"), "cgSerial")} onClick={() => insert(index + 1)}>
          <Plus />{t("cgAdd")}</button>
        <span class="grow" />
        <Icon name="earlier" label={t("cgEarlier")} disabled={protectedNode || !index || nodes[index - 1]?.locked}
          onClick={() => move(index, index - 1)}><ArrowLeft /></Icon>
        <Icon name="later" label={t("cgLater")} disabled={protectedNode || index >= nodes.length - 1 || nodes[index + 1]?.locked}
          onClick={() => move(index, index + 1)}><ArrowRight /></Icon>
        <Icon name="resetNode" label={t("cgResetNode")} disabled={protectedNode} onClick={reset}><RotateCcw /></Icon>
        <Icon name="removeNode" label={shortcutTitle(t("cgRemoveNode"), "cgRemoveNode")} disabled={protectedNode || nodes.length <= 1}
          onClick={remove}><Trash2 /></Icon>
      </div>
    </fieldset>
  </DockCard>;
}
