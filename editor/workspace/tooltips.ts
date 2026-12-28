// Use one tooltip per document, including detached mixer windows.
export function installTooltips(doc: Document) {
  const view = doc.defaultView!;
  const tip = doc.createElement("div");
  tip.className = "sn-tooltip";
  tip.id = "scenotion-tooltip";
  tip.setAttribute("role", "tooltip");
  tip.popover = "manual";
  let anchor: HTMLElement | undefined;
  let control: HTMLElement | undefined;
  let timer: number | undefined;
  const hide = () => {
    view.clearTimeout(timer);
    tip.remove();
    if (control?.getAttribute("aria-describedby") === tip.id)
      control.removeAttribute("aria-describedby");
    anchor = control = undefined;
  };
  function reveal(event: Event) {
    const target = event.target as HTMLElement;
    const focus = event.type === "focusin";
    if (focus && !target.matches(":focus-visible")) return;
    const next = target.closest<HTMLElement>("[data-tip]");
    if (anchor === next) return;
    hide();
    if (!next?.dataset.tip || (event as PointerEvent).buttons || target.closest("option")) return;
    anchor = next;
    control = target.closest<HTMLElement>("select, input, textarea, button, summary") ?? next;
    timer = view.setTimeout(
      () => {
        if (!next.isConnected || !next.dataset.tip || !control) return;
        tip.textContent = next.dataset.tip;
        (next.closest("dialog, .sn") ?? doc.body).append(tip);
        if (!control.hasAttribute("aria-describedby"))
          control.setAttribute("aria-describedby", tip.id);
        tip.showPopover();
        const box = control.getBoundingClientRect();
        const { width, height } = tip.getBoundingClientRect();
        const left = box.left + (box.width - width) / 2;
        const top =
          box.bottom + height + 16 <= view.innerHeight ? box.bottom + 8 : box.top - height - 8;
        tip.style.left = Math.max(8, Math.min(left, view.innerWidth - width - 8)) + "px";
        tip.style.top = Math.max(8, top) + "px";
      },
      focus ? 180 : 400,
    );
  }
  doc.addEventListener("pointerover", reveal);
  doc.addEventListener("pointerout", (event) => {
    if (anchor && !(event.relatedTarget instanceof view.Node && anchor.contains(event.relatedTarget)))
      hide();
  });
  doc.addEventListener("focusin", reveal);
  doc.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && tip.isConnected) {
        event.preventDefault();
        event.stopPropagation();
      }
      hide();
    },
    true,
  );
  for (const event of ["focusout", "pointerdown", "scroll", "close", "input"])
    doc.addEventListener(event, hide, true);
  view.addEventListener("blur", hide);
  view.addEventListener("resize", hide);
}
