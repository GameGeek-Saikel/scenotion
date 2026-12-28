import { describe, expect, it } from "vitest";
import { arrange, dock, dropAt, leaves, mirrorDock, readDock, resizeDock, split } from "../editor/workspace/docking";
import { defaultBindings, readBindings } from "../editor/workspace/keymap";

const frame = { x: 0, y: 0, width: 1400, height: 860 };
const tree = split("x", .22, split("y", .6, "media", "fx"),
  split("y", .58, split("x", .67, "preview", "inspector"), "timeline"));
const ids = leaves(tree);
const { cards } = arrange(tree, ids, frame, {});

describe("workspace docking", () => {
  it("mirrors nested columns without reversing rows or changing saved pane sizes", () => {
    const mirrored = mirrorDock(tree);
    expect(leaves(mirrored)).toEqual(["inspector", "preview", "timeline", "media", "fx"]);
    const restored = arrange(mirrorDock(mirrored), ids, frame, {}).cards;
    for (const [id, rect] of cards) {
      expect(restored.get(id)?.x).toBeCloseTo(rect.x);
      expect(restored.get(id)?.width).toBeCloseTo(rect.width);
    }
  });

  it("uses the outside edges for full rows and columns", () => {
    for (const [x, y, edge] of [[12, 170, "left"], [1395, 300, "right"],
      [500, 16, "top"], [600, 859, "bottom"]] as const) {
      const drop = dropAt(x, y, frame, cards, "media")!;
      expect(drop).toEqual({ edge });
      const moved = dock(tree, "media", drop);
      const pane = arrange(moved, ids, frame, {}).cards.get("media")!;
      if (edge === "left" || edge === "right") expect(pane.height).toBe(frame.height);
      else expect(pane.width).toBe(frame.width);
      expect(leaves(moved).sort()).toEqual([...ids].sort());
    }
  });

  it("docks alongside the timeline and preserves all other cells", () => {
    const drop = dropAt(1320, 650, frame, cards, "media")!;
    expect(drop).toEqual({ edge: "right", target: "timeline" });
    const next = dock(tree, "media", drop);
    const result = arrange(next, ids, frame, {}).cards;
    const media = result.get("media")!, timeline = result.get("timeline")!;
    expect(media.y).toBe(timeline.y);
    expect(media.x).toBe(timeline.x + timeline.width + 8);
    expect(media.x + media.width).toBe(frame.width);
    expect(media.y + media.height).toBe(frame.height);
    expect(result.get("preview")).toEqual(cards.get("preview"));
    expect(dropAt(-5, 40, frame, cards, "media")).toBeUndefined();
    expect(dropAt(140, 80, frame, cards, "media")).toBeUndefined();
  });

  it("swaps both positions without removing either panel", () => {
    const drop = dropAt(1180, 260, frame, cards, "media")!;
    expect(drop).toEqual({ edge: "center", target: "inspector" });
    const result = arrange(dock(tree, "media", drop), ids, frame, {}).cards;
    expect(result.get("inspector")).toEqual(cards.get("media"));
    expect(result.get("media")).toEqual(cards.get("inspector"));
    expect(result.size).toBe(ids.length);
  });

  it("restores hidden panels after resizing and bounds the split", () => {
    const visible = ids.filter(id => id !== "preview");
    const { dividers, cards } = arrange(tree, visible, frame, {});
    expect(cards.has("preview")).toBe(false);
    expect(dividers).toHaveLength(3);
    const next = resizeDock(tree, dividers[0].branch, .02);
    const restored = arrange(next, ids, frame, { media: [240, 180] });
    expect(restored.cards.size).toBe(ids.length);
    expect(restored.cards.get("media")!.width).toBe(240);
    expect(arrange(next, ["timeline"], frame, {}).cards.get("timeline")).toEqual(frame);
  });

  it("ignores invalid saved layouts and bindings", () => {
    expect(readDock(JSON.stringify(tree), ids)).toEqual(tree);
    for (const raw of ["{", "null", JSON.stringify({ ...tree, ratio: 1 }),
      JSON.stringify({ ...tree, second: tree.first }), JSON.stringify(tree.first)])
      expect(readDock(raw, ids)).toBeNull();
    for (const classic of [true, false]) {
      expect(readBindings(classic, '{"blade":["KeyG"]}').blade).toEqual(["KeyG"]);
      expect(readBindings(classic, '{"blade":["KeyN"]}')).toEqual(defaultBindings(classic));
      expect(readBindings(classic, '{"blade":["KeyInvalid"]}')).toEqual(defaultBindings(classic));
      expect(readBindings(classic, '{"cvTool_brush":["KeyN"]}').cvTool_brush).toEqual(["KeyN"]);
      expect(readBindings(classic, '{"cvTool_brush":["Mod+KeyS"]}')).toEqual(defaultBindings(classic));
      expect(readBindings(classic, '{"cgSerial":["Space"]}')).toEqual(defaultBindings(classic));
      expect(readBindings(classic, '{"select":[]}').select).toEqual([]);
    }
  });
});
