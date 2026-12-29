import { expect, it, vi } from "vitest";
import type { RenderJob } from "../src/narration/delivery";
import { cancelJob, checkCancellation, markRender, runBatch, stopBatch } from "../server/renderQueue";

function makeJob(id: string): RenderJob {
  return { id, project: "studio", revision: "original", status: "queued", stage: "prepare",
    progress: 0, time: 0, files: [], warnings: [] };
}

it("limits startup timings to the traced attempt", async () => {
  const row = makeJob("trace");
  const render = async (job: RenderJob) => {
    markRender(job, "firstInput");
    job.files.push("render.mp4");
  };
  try {
    vi.stubEnv("SCENOTION_EXPORT_TRACE", "1");
    await runBatch([row], render);
    expect(row.timings?.map(t => t.event)).toEqual(["firstInput", "done"]);
    expect(row.timings?.every(t => t.ms >= 0)).toBe(true);
    vi.stubEnv("SCENOTION_EXPORT_TRACE", undefined);
    await runBatch([row], render);
    expect(row.timings).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("skips a cancelled waiting job without interrupting its neighbors", async () => {
  const jobs = ["first", "second", "third"].map(makeJob);
  const seen: string[] = [];
  await runBatch(jobs, async job => {
    if (job === jobs[0]) {
      expect(jobs[1].status).toBe("waiting");
      expect(() => cancelJob(jobs[1], jobs[1].attempt, () => { throw Error("Approval required"); }))
        .toThrow(/Approval required/);
      expect(jobs[1].status).toBe("waiting");
      cancelJob(jobs[1], jobs[1].attempt);
      expect(cancelJob(jobs[1], jobs[1].attempt).status).toBe("cancelled");
    }
    seen.push(job.id);
    job.files.push(job.id + ".mp4");
  });
  expect(seen).toEqual(["first", "third"]);
  expect(jobs.map(j => j.status)).toEqual(["done", "cancelled", "done"]);
});

it("keeps completed parts and drops the thumbnail when a frame is cancelled", async () => {
  const job = makeJob("first");
  await runBatch([job], async task => {
    task.files.push("first.mp4");
    task.preview = "jpeg";
    task.stage = "frames";
    cancelJob(task, task.attempt);
    expect(task.status).toBe("running");
    expect(task.cancelRequested).toBe(true);
    checkCancellation(task);
    task.files.push("partial.mp4");
  });
  expect(job.status).toBe("cancelled");
  expect(job.files).toEqual(["first.mp4"]);
  expect(job.cancelRequested).toBeUndefined();
  expect(job.preview).toBeUndefined();
  expect(job.error).toBeUndefined();
});

it("stops a batch even if the next row started during confirmation, and preserves later jobs", async () => {
  const batch = ["first", "second", "third"].map(makeJob);
  const later = makeJob("later");
  let attempts: (string | undefined)[] = [];
  await runBatch(batch, async job => {
    if (job === batch[0]) {
      attempts = batch.map(row => row.attempt);
      job.files.push("first.mp4");
      return;
    }
    expect(job).toBe(batch[1]);
    expect(stopBatch([...batch, later], attempts)).toBe(job);
    expect(job.cancelRequested).toBe(true);
    expect(batch[2].status).toBe("cancelled");
  });
  expect(batch.map(row => row.status)).toEqual(["done", "cancelled", "cancelled"]);
  expect(later.status).toBe("queued");
  await runBatch(batch.slice(1), async job => {
    expect(() => stopBatch(batch, attempts)).toThrow(/attempt changed/);
    expect(() => stopBatch(batch, undefined)).toThrow(/attempt changed/);
    job.files.push(job.id + ".mp4");
  });
  expect(batch.map(row => row.status)).toEqual(["done", "done", "done"]);
});

it("stops waiting exports without interrupting file publication", async () => {
  const batch = ["publishing", "waiting"].map(makeJob);
  await runBatch(batch, async job => {
    job.stage = "publish";
    stopBatch(batch, batch.map(row => row.attempt));
    job.files.push("finished.mp4");
  });
  expect(batch.map(row => row.status)).toEqual(["done", "cancelled"]);
});

it("locks publication and terminal results against late cancellation", async () => {
  const job = makeJob("final");
  expect(() => cancelJob(job, undefined)).toThrow(/attempt changed/);
  await runBatch([job], async task => {
    task.stage = "publish";
    expect(() => cancelJob(job, job.attempt)).toThrow(/no longer/);
    task.files.push("final.mp4");
  });
  expect(() => cancelJob(job, job.attempt)).toThrow(/no longer/);
  expect(job.status).toBe("done");
  expect(job.progress).toBe(1);
});

it("rejects cancellation for an earlier attempt and keeps retries in draft mode", async () => {
  const job = makeJob("retry");
  job.draft = true;
  await runBatch([job], async task => { cancelJob(task, task.attempt); });
  expect(job.status).toBe("cancelled");
  const stale = job.attempt;
  await runBatch([job], async task => {
    expect(task.attempt).not.toBe(stale);
    expect(() => cancelJob(task, stale)).toThrow(/attempt changed/);
    expect(task.draft).toBe(true);
    task.files.push("draft.mp4");
  });
  expect(job.status).toBe("done");
});

it("does not mask an encoder error that races a stop request", async () => {
  const job = makeJob("failure");
  await runBatch([job], async task => {
    cancelJob(task, task.attempt);
    throw Error("No encoder");
  });
  expect(job.status).toBe("error");
  expect(job.error).toBe("No encoder");
  expect(job.cancelRequested).toBeUndefined();
});
