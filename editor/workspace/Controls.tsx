/** @jsxImportSource preact */
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { ChevronDown } from "lucide-preact";

export function dismissBackdrop(event: MouseEvent) {
  const dialog = event.currentTarget as HTMLDialogElement;
  if (event.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  if (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  )
    dialog.close();
}

export function Dropdown({
  label,
  name,
  children,
  disabled,
  anchor,
  trigger,
  buttonClass,
  align = "start",
  role,
}: {
  label: string;
  name: string;
  children: ComponentChildren;
  disabled?: boolean;
  anchor?: string;
  trigger?: ComponentChildren;
  buttonClass?: string;
  align?: "start" | "end";
  role?: "menu";
}) {
  const list = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const focusLast = useRef(false);
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    if (!expanded) return;
    const menu = list.current!;
    const target = button.current!;
    const view = target.ownerDocument.defaultView!;
    const box = anchor || trigger ? target : target.parentElement!;
    function position() {
      const rect = box.getBoundingClientRect();
      const below = view.innerHeight - rect.bottom - 12;
      const above = rect.top - 12;
      const up = below < menu.scrollHeight + 2 && above > below;
      menu.style.setProperty("--menu-space", Math.max(0, up ? above : below) + "px");
      const rtl = view.getComputedStyle(target).direction === "rtl";
      const left = (align === "end") !== rtl ? rect.right - menu.offsetWidth : rect.left;
      menu.style.left =
        Math.max(6, Math.min(left, view.innerWidth - menu.offsetWidth - 6)) + "px";
      menu.style.top = (up ? rect.top - menu.offsetHeight - 6 : rect.bottom + 6) + "px";
    }
    position();
    const options = menu.querySelectorAll<HTMLElement>("a, button:enabled");
    const selected = menu.querySelector<HTMLElement>(
      '[aria-current="page"], [aria-pressed="true"], [aria-checked="true"]',
    );
    menu.scrollTop = focusLast.current ? menu.scrollHeight : 0;
    (focusLast.current ? options[options.length - 1] : (selected ?? options[0]))?.focus({
      preventScroll: true,
    });
    function followScroll(event: Event) {
      if ((event.target as Node | null)?.contains?.(box)) position();
    }
    const observer = new ResizeObserver(position);
    observer.observe(box);
    observer.observe(menu);
    view.addEventListener("resize", position);
    view.addEventListener("scroll", followScroll, true);
    return () => {
      observer.disconnect();
      view.removeEventListener("resize", position);
      view.removeEventListener("scroll", followScroll, true);
    };
  }, [expanded, align]);
  function open(last = false) {
    const menu = list.current!;
    if (menu.matches(":popover-open")) return menu.hidePopover();
    focusLast.current = last;
    menu.showPopover();
    setExpanded(true);
  }
  return (
    <>
      <button
        type="button"
        ref={button}
        disabled={disabled}
        class={buttonClass ? name + " " + buttonClass : name}
        title={label}
        aria-label={label}
        aria-expanded={expanded}
        aria-haspopup={role}
        aria-controls={name + "-menu"}
        popovertarget={name + "-menu"}
        onKeyDown={(e) => {
          if (!role) return;
          e.stopPropagation();
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            open(e.key === "ArrowUp");
          }
        }}
        onClick={(e) => {
          e.preventDefault();
          open();
        }}
      >
        {trigger ?? (
          <>
            {anchor && <span>{anchor}</span>}
            <ChevronDown />
          </>
        )}
      </button>
      <div
        id={name + "-menu"}
        ref={list}
        popover="auto"
        role={role}
        class={"dropdown " + name + "-list"}
        aria-label={label}
        onToggle={(e) => setExpanded(e.currentTarget.matches(":popover-open"))}
        onClick={(e) => {
          const item = (e.target as Element).closest("a,button:enabled");
          if (item && !item.hasAttribute("data-keep-open")) list.current?.hidePopover();
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Tab") {
            list.current?.hidePopover();
            return;
          }
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
          e.preventDefault();
          const options = Array.from(
            e.currentTarget.querySelectorAll<HTMLElement>("a, button:enabled"),
          );
          const index = options.indexOf(e.currentTarget.ownerDocument.activeElement as HTMLElement);
          const next =
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? options.length - 1
                : (index + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
          options[next]?.focus();
        }}
      >
        {(!role || expanded) && children}
      </div>
    </>
  );
}
