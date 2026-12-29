import { randomUUID } from "node:crypto";
import type { RenderJob } from "../src/narration/delivery";
import { HttpError } from "./files.ts";

const starts = new WeakMap<RenderJob, number>();

/** Opt-in milestones in milliseconds since the attempt began, including repeated parts. */
export function markRender(job: RenderJob, event: string) {
  if (job.timings) job.timings.push({ event, ms: Math.round(performance.now() - starts.get(job)!) });
}

export class RenderCancelled extends HttpError {
  constructor() {
    super(409, "Render cancelled");
  }
}

/** Never interrupt the copy of a finished group of files. */
export function checkCancellation(job: RenderJob) {
  if (job.cancelRequested) throw new RenderCancelled();
}

export function cancelJob(job: RenderJob, attempt: unknown, authorize?: () => void) {
  if (!job.attempt || job.attempt !== attempt)
    throw new HttpError(409, "Render attempt changed. Refresh the queue.");
  if (job.status === "cancelled") return job;
  if (job.status !== "waiting" && (job.status !== "running" || job.stage === "publish"))
    throw new HttpError(409, "This render can no longer be cancelled.");
  authorize?.();
  if (job.status === "waiting") job.status = "cancelled";
  else job.cancelRequested = true;
  return job;
}

/** Stop only the attempts visible when the user confirmed. A waiting job may
 * have started in the meantime, or a finished row may already have been retried.
 */
export function stopBatch(jobs: RenderJob[], attempts: unknown) {
  const requested = new Set(Array.isArray(attempts) ? attempts : []);
  const batch = jobs.filter(job => job.attempt && requested.has(job.attempt) &&
    (job.status === "waiting" || (job.status === "running" && job.stage !== "publish")));
  if (!batch.length) throw new HttpError(409, "Render attempt changed. Refresh the queue.");
  for (const job of batch) cancelJob(job, job.attempt);
  return batch[0];
}

/** A queued row keeps its ID on retry. Give each run a distinct cancellation token. */
export async function runBatch(batch: RenderJob[], render: (job: RenderJob) => Promise<void>) {
  for (const job of batch) {
    job.attempt = randomUUID();
    job.status = "waiting";
  }
  for (const job of batch) {
    if (job.status === "cancelled") continue;
    const started = Date.now();
    if (process.env.SCENOTION_EXPORT_TRACE === "1") {
      starts.set(job, performance.now());
      job.timings = [];
    } else delete job.timings;
    Object.assign(job, {
      elapsed: undefined,
      recoveries: 0,
      videoEncoder: undefined,
      videoFallback: undefined,
      renderStats: undefined,
      status: "running",
      stage: "prepare",
      progress: 0,
      time: 0,
      error: undefined,
      locale: undefined,
      clipId: undefined,
      files: [],
      warnings: [],
    });
    try {
      await render(job);
      checkCancellation(job);
      if (!job.files.length) throw Error("No output. Check track visibility, audio and subtitles.");
      job.progress = 1;
      job.status = "done";
    } catch (error) {
      if (error instanceof RenderCancelled) {
        job.status = "cancelled";
        continue;
      }
      job.status = "error";
      const e = error as Error & { stderr?: string; killed?: boolean };
      job.error = (e.killed ? "FFmpeg timed out. " : "") +
        (e.stderr?.trim() || e.message || String(error)).slice(-1200);
    } finally {
      markRender(job, "done");
      job.elapsed = Date.now() - started;
      delete job.cancelRequested;
      delete job.preview;
    }
  }
}
