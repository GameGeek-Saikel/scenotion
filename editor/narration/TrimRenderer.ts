import { SequenceRenderer, withSceneLanguage } from "./sources";
import { finishFrame } from "./composite";
import { current, locale, projectDefaults, state } from "./studio";
import { runtime } from "../plugins/state";
import type { TrimPart } from "../../src/narration/trimEdit";
import type { Timeline } from "../../src/narration/timeline";

const capacity = 12;

/** One decoder per edge. Do not compete with the main player's full-frame cache. */
export class TrimRenderer {
  private renderer = new SequenceRenderer();
  private buffer = document.createElement("canvas");
  private frames = new Map<string, HTMLCanvasElement>();
  private generation = 0;
  private closed = false;

  dispose() {
    this.closed = true;
    this.generation++;
    this.frames.clear();
    this.renderer.dispose();
  }

  show(canvas: HTMLCanvasElement, part: TrimPart, at: number, fps: number) {
    const generation = ++this.generation;
    const track = current()!;
    const revision = state.peek()!.revision;
    const language = track.locale;
    const valid = () => !this.closed && generation === this.generation && language === locale.peek() &&
      revision === state.peek()?.revision;
    const { width, height } = track.settings ?? projectDefaults;
    const scale = Math.min(1, 384 / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const key = [revision, language, fps, w, h, part.clip.id, part.input, part.output, at].join("/");
    const present = (image: HTMLCanvasElement) => {
      if (!valid()) return;
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const ctx = canvas.getContext("2d")!;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(image, 0, 0);
      canvas.dataset.ready = "true";
      canvas.dataset.at = String(at);
      this.frames.delete(key);
      this.frames.set(key, image);
    };
    canvas.dataset.ready = "false";
    delete canvas.dataset.at;
    canvas.title = "";
    const hit = this.frames.get(key);
    if (hit) {
      present(hit);
      return;
    }
    // Coalesce pointer movement before taking the shared scene lock.
    const ticket = requestAnimationFrame(() => {
      if (!valid()) return;
      void withSceneLanguage(language, async () => {
        if (!valid()) return;
        const item = track.video?.find(v => v.clip.id === part.clip.id);
        const clip = { ...(item?.clip ?? part.clip), in: part.input, out: part.output };
        const time = (at - part.input) / clip.speed;
        const end = time + 1 / fps;
        // The edge time is already in source seconds. Applying the language clock
        // again would move the sampled frame when a voice take retimes a motion.
        const edge: Timeline = {
          ...track, transitions: [], captions: false, clocks: Array.from({ length: (clip.lane ?? 0) + 1 }, () => []),
          video: [{ clip, start: 0, end, hidden: false }], pictureEnd: end,
        };
        const buffer = this.buffer;
        if (buffer.width !== w) buffer.width = w;
        if (buffer.height !== h) buffer.height = h;
        const pipeline = runtime.grading?.pipeline(edge.settings);
        const ctx = pipeline?.context(buffer) ?? buffer.getContext("2d")!;
        ctx.reset();
        await this.renderer.draw(ctx, edge, time, fps, false, false);
        if (!valid()) return;
        await finishFrame(ctx, edge, part.start + time, false);
        if (!valid()) return;
        const oldest = this.frames.size >= capacity ? this.frames.keys().next().value : undefined;
        const image = oldest ? this.frames.get(oldest)! : document.createElement("canvas");
        if (oldest) this.frames.delete(oldest);
        if (image.width !== w) image.width = w;
        if (image.height !== h) image.height = h;
        const output = image.getContext("2d")!;
        output.clearRect(0, 0, w, h);
        if (pipeline) pipeline.display(buffer, output);
        else output.drawImage(buffer, 0, 0);
        present(image);
      }).catch(error => {
        if (!valid()) return;
        canvas.dataset.ready = "error";
        canvas.title = String(error);
      }).finally(() => { if (this.closed) this.renderer.dispose(); });
    });
    return () => {
      this.generation++;
      cancelAnimationFrame(ticket);
    };
  }
}
