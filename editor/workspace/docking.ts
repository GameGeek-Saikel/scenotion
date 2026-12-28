export type Axis = "x" | "y";
export type DockTree = string | Branch;
export type Branch = { axis: Axis; ratio: number; first: DockTree; second: DockTree };
export type Rect = { x: number; y: number; width: number; height: number };
export type Edge = "left" | "right" | "top" | "bottom";
export type Drop = { target: string; edge: Edge | "center" } | { edge: Edge; target?: undefined };
export const split = (axis: Axis, ratio: number, first: DockTree, second: DockTree): Branch =>
  ({ axis, ratio, first, second });

/** Mirror horizontal splits while keeping each pane's share of the available space. */
export function mirrorDock(tree: DockTree): DockTree {
  if (typeof tree === "string") return tree;
  const first = mirrorDock(tree.first), second = mirrorDock(tree.second);
  return tree.axis === "x" ? split("x", 1 - tree.ratio, second, first) : split("y", tree.ratio, first, second);
}

export function leaves(tree: DockTree): string[] {
  return typeof tree === "string" ? [tree] : [...leaves(tree.first), ...leaves(tree.second)];
}

/** A saved layout must contain every pane exactly once, including disabled plugins. */
export function readDock(raw: string | null, names: string[]): DockTree | null {
  if (!raw) return null;
  const missing = new Set(names);
  function valid(node: DockTree, depth: number): boolean {
    if (typeof node === "string") return missing.delete(node);
    return !!node && depth < names.length && (node.axis === "x" || node.axis === "y") &&
      Number.isFinite(node.ratio) && node.ratio > 0 && node.ratio < 1 &&
      valid(node.first, depth + 1) && valid(node.second, depth + 1);
  }
  try {
    const tree = JSON.parse(raw);
    return valid(tree, 0) && !missing.size ? tree : null;
  } catch {
    return null;
  }
}

function mapLeaves(node: DockTree, change: (id: string) => DockTree | null): DockTree | null {
  if (typeof node === "string") return change(node);
  const first = mapLeaves(node.first, change), second = mapLeaves(node.second, change);
  return !first ? second : !second ? first : { ...node, first, second };
}

export function dock(tree: DockTree, source: string, drop: Drop): DockTree {
  const { edge, target } = drop;
  if (source === target) return tree;
  if (edge === "center")
    return mapLeaves(tree, id => id === source ? target : id === target ? source : id)!;
  const rest = mapLeaves(tree, id => id === source ? null : id);
  if (!rest) return tree;
  const axis = edge === "left" || edge === "right" ? "x" : "y";
  const share = target ? (axis === "x" && target === "timeline" ? 0.32 : 0.5) : axis === "x" ? 0.24 : 0.32;
  const pair = (other: DockTree) => edge === "left" || edge === "top"
    ? split(axis, share, source, other) : split(axis, 1 - share, other, source);
  return target ? mapLeaves(rest, id => id === target ? pair(id) : id)! : pair(rest);
}

export function resizeDock(tree: DockTree, branch: Branch, ratio: number): DockTree {
  if (typeof tree === "string") return tree;
  if (tree === branch) return { ...tree, ratio };
  return { ...tree, first: resizeDock(tree.first, branch, ratio), second: resizeDock(tree.second, branch, ratio) };
}

function edgeAt(x: number, y: number, box: Rect, outer = false): Edge | undefined {
  const dx = x - box.x, dy = y - box.y;
  if (dx < 0 || dy < 0 || dx > box.width || dy > box.height) return;
  const horizontal = Math.min(dx, box.width - dx) / (outer ? 22 : box.width * 0.25);
  const vertical = Math.min(dy, box.height - dy) / (outer ? 22 : box.height * 0.25);
  if (Math.min(horizontal, vertical) > 1) return;
  if (horizontal < vertical) return dx < box.width / 2 ? "left" : "right";
  return dy < box.height / 2 ? "top" : "bottom";
}

export function dropAt(x: number, y: number, frame: Rect, cards: Map<string, Rect>, source: string): Drop | undefined {
  const edge = edgeAt(x, y, frame, true);
  if (edge) return { edge };
  for (const [target, box] of cards) {
    if (target === source || x < box.x || y < box.y || x > box.x + box.width || y > box.y + box.height) continue;
    return { target, edge: edgeAt(x, y, box) ?? "center" };
  }
}

const gap = 8;
export type Divider = { branch: Branch; rect: Rect; size: number; value: number; min: number; max: number };
export type Minimums = Record<string, [number, number]>;

/** Collapse hidden panes for display only. Keep the original branch for resizing and restoring. */
export function arrange(tree: DockTree, visible: string[], frame: Rect, minimums: Minimums) {
  const cards = new Map<string, Rect>();
  const dividers: Divider[] = [];
  const sizes = new Map<DockTree, [number, number]>();
  function measure(node: DockTree): [number, number] | undefined {
    let result: [number, number] | undefined;
    if (typeof node === "string") {
      if (visible.includes(node)) result = minimums[node] ?? [175, 120];
    } else {
      const a = measure(node.first), b = measure(node.second);
      result = !a ? b : !b ? a : node.axis === "x"
        ? [a[0] + gap + b[0], Math.max(a[1], b[1])]
        : [Math.max(a[0], b[0]), a[1] + gap + b[1]];
    }
    if (result) sizes.set(node, result);
    return result;
  }
  function place(node: DockTree, box: Rect) {
    if (typeof node === "string") {
      cards.set(node, box);
      return;
    }
    const a = sizes.get(node.first), b = sizes.get(node.second);
    if (!a || !b) return place(a ? node.first : node.second, box);
    const axis = node.axis, horizontal = axis === "x";
    const dim = horizontal ? "width" : "height", index = horizontal ? 0 : 1;
    const size = Math.max(2, box[dim] - gap);
    const scale = Math.min(1, size / (a[index] + b[index]));
    const min = Math.max(1, Math.round(a[index] * scale)), max = Math.max(min, size - Math.round(b[index] * scale));
    const value = Math.min(max, Math.max(min, Math.round(size * node.ratio)));
    dividers.push({ branch: node, size, value, min, max, rect: { ...box, [axis]: box[axis] + value, [dim]: gap } });
    place(node.first, { ...box, [dim]: value });
    place(node.second, { ...box, [axis]: box[axis] + value + gap, [dim]: size - value });
  }
  if (measure(tree)) place(tree, frame);
  return { cards, dividers };
}
