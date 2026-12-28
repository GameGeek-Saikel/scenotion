import { afterEach, expect, it, vi } from "vitest";
import { dragTime, scrollTime, timeScroll, timeX } from "../editor/workspace/timeAxis";
import { bindings } from "../editor/workspace/keymap";

afterEach(() => { vi.unstubAllGlobals(); });

it.each(["ltr", "rtl"])("keeps seek, scroll and drag on the same %s time axis", dir => {
  vi.stubGlobal("document", { documentElement: { dir } });
  const rtl = dir === "rtl";
  const view = { scrollLeft: 0 } as Element;
  const bounds = { left: 100, right: 700 };
  const x = rtl ? 580 : 220;
  expect(timeX(x, bounds)).toBe(120);
  const start = dragTime(x, view);
  scrollTime(view, 60);
  expect(view.scrollLeft).toBe(rtl ? -60 : 60);
  expect(timeScroll(view)).toBe(60);
  expect(dragTime(x + (rtl ? -20 : 20), view) - start).toBe(80);
  expect(bindings(false).next).toEqual([rtl ? "ArrowLeft" : "ArrowRight"]);
});
