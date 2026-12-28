import type { TimedTransition } from "../src/narration/transitions";

// Only numeric ordinates from a validated pack enter the expression. FFmpeg evaluates it per sample.
function fade(t: TimedTransition, incoming: boolean, offset: number, rate: number) {
  const { overlap, curve } = t.audio!;
  const start = Math.max(0, Math.round(offset * rate));
  const count = Math.max(1, Math.round((t.end - t.start) * rate / (overlap ? 1 : 2)));
  if (typeof curve === "string") return "afade=t=" + (incoming ? "in" : "out") +
    ":ss=" + start + ":ns=" + count + ":curve=" + (curve === "equalPower" ? "qsin" : "tri");
  const values = incoming ? curve.incoming : curve.outgoing;
  const x = "(n-" + start + ")*" + (values.length - 1) + "/" + count;
  const terms = values.slice(1).map((y, i) =>
    "(" + (y - values[i]) + ")*clip(" + x + "-" + i + ",0,1)");
  return "aeval='val(ch)*(" + [values[0], ...terms].join("+") + ")':c=same";
}

export function audioFades(transitions: TimedTransition[], rate: number) {
  const starts = new Map<string, TimedTransition>();
  const ends = new Map<string, TimedTransition>();
  for (const t of transitions) if (t.audio) {
    starts.set(t.kind + ":" + t.right, t);
    ends.set(t.kind + ":" + t.left, t);
  }
  return (kind: "audio" | "voice", id: string, length: number) => {
    const a = starts.get(kind + ":" + id), b = ends.get(kind + ":" + id);
    const head = a?.audio?.overlap ? a.cut - a.start : 0;
    const tail = b?.audio?.overlap ? b.end - b.cut : 0;
    const filters: string[] = [];
    if (a) filters.push(fade(a, true, 0, rate));
    if (b) filters.push(fade(b, false, length + head - (b.cut - b.start), rate));
    return { head, tail, duration: length + head + tail, filters };
  };
}
