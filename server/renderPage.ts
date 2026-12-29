import type { Browser, Page } from "playwright-core";
import type { FrameRequest } from "../src/narration/delivery";
import type { Studio } from "../src/narration/timeline";
import { bindFrameTransport } from "./frameTransport.ts";
import { prepareGpuPage } from "./gpuPage.ts";
import { managed } from "./projectFiles.ts";
import { RenderCancelled } from "./renderQueue.ts";

export class RenderInterrupted extends Error {}

export function renderUrl(port: number, state: Studio, locale: string, id: string, draft: boolean) {
  const { script: { project }, revision } = state;
  const entry = state.library?.entry ?? (project === "code-viewport" ? "code-scroll" : project);
  const params = new URLSearchParams({
    locale, exportId: id, revision, draft: String(draft),
    ...(managed(project) && { library: project }),
  });
  return "http://localhost:" + port + "/src/projects/" + entry + "?" + params;
}

/** Keep the approved studio private to this compositor, including PNG fallback and cover pages. */
export async function bindRenderSnapshot(page: Page, port: number, snapshot: Studio) {
  const project = snapshot.script.project;
  const base = "http://localhost:" + port + "/__scenotion/narration/";
  const query = "?project=" + encodeURIComponent(project);
  const studio = base + "studio" + query;
  const native = base + "native-frame" + query;
  // Playwright's page.route pauses every request, including 50 MB UHD uploads.
  // Filter in Chromium so only the two snapshot endpoints reach this session.
  const session = await page.context().newCDPSession(page);
  const { frameTree } = await session.send("Page.getFrameTree");
  session.on("Fetch.requestPaused", async ({ requestId, frameId, request }) => {
    const reply = (responseCode: number, type: string, body: Buffer) => session.send("Fetch.fulfillRequest", {
      requestId, responseCode, body: body.toString("base64"),
      responseHeaders: [{ name: "Content-Type", value: type }, { name: "Cache-Control", value: "no-store" }],
    });
    try {
      if (request.url !== studio && request.url !== native)
        return await session.send("Fetch.continueRequest", { requestId });
      if (frameId !== frameTree.frame.id || request.method !== (request.url === studio ? "GET" : "POST"))
        return await session.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
      if (request.url === studio)
        return await reply(200, "application/json; charset=utf-8", Buffer.from(JSON.stringify(snapshot)));
      const body = request.postDataEntries?.length
        ? Buffer.concat(request.postDataEntries.map(entry => Buffer.from(entry.bytes ?? "", "base64"))).toString("utf8")
        : request.postData ?? "";
      const { nativeFrame } = await import("./nativeMotion.ts");
      const { bytes, format } = await nativeFrame(project, JSON.parse(body), snapshot);
      await reply(200, format, bytes);
    } catch (e) {
      // The compositor can close while a fallback frame is still rendering.
      await reply(422, "text/plain; charset=utf-8", Buffer.from(String(e))).catch(() => {});
    }
  });
  await session.send("Fetch.enable", {
    patterns: [studio, native].map(url => ({ urlPattern: url.replace("?", "\\?") })),
  });
}

export async function renderPage(
  browser: Browser, url: string, request: FrameRequest,
  receive: Parameters<typeof bindFrameTransport>[1],
  snapshot?: Studio,
) {
  let resume = request.start;
  const deferred = await renderDocument(browser, url, request, async (...args) => {
    await receive(...args);
    resume = (args[2] + 1) / args[1];
  }, snapshot);
  if (deferred && (request.end === undefined || resume < request.end - 1e-6))
    await renderDocument(browser, url, { ...request, start: resume, gpuLayers: false }, receive, snapshot);
}

async function renderDocument(
  browser: Browser, url: string, request: FrameRequest,
  receive: Parameters<typeof bindFrameTransport>[1],
  snapshot?: Studio,
) {
  const page = await browser.newPage();
  let reason = "";
  let frameError: Error | undefined;
  let lastFrame = Date.now();
  let interrupted = false;
  const watchdog = setInterval(() => {
    if (interrupted || Date.now() - lastFrame < 120_000) return;
    interrupted = true;
    reason = "No new frame for 120 seconds. Check the source decoder and video encoder.";
    void page.close().catch(() => {});
  }, 2000);
  // A development server reload recreates the original page request. Stop it before
  // the new document can replay accepted frames into the same encoder.
  let documentStarted = false;
  page.on("framenavigated", frame => {
    if (frame !== page.mainFrame() || frame.url() !== url || interrupted) return;
    if (documentStarted) {
      interrupted = true;
      reason = "Render page reloaded";
      void page.close().catch(() => {});
    }
    documentStarted = true;
  });
  page.on("crash", () => {
    interrupted = true;
    reason = "Render browser crashed";
  });
  page.on("pageerror", e => { reason ||= e.message; });
  if (request.previewCache) page.on("requestfailed", req => {
    if (req.url().endsWith("/narration/frame")) reason ||= "Frame upload failed " + req.failure()?.errorText;
  });
  let disconnect: Awaited<ReturnType<typeof bindFrameTransport>> | undefined;
  try {
    const lightweight = snapshot && await prepareGpuPage(page, url, snapshot, request);
    if (snapshot && !lightweight) await bindRenderSnapshot(page, Number(new URL(url).port), snapshot);
    if (!lightweight && process.env.SCENOTION_NATIVE_BITMAP !== "0") {
      const { bindNativeBitmaps } = await import("./nativeBitmaps.ts");
      await bindNativeBitmaps(page, url, snapshot);
    }
    disconnect = await bindFrameTransport(page, async (...frame) => {
      if (interrupted) throw new RenderInterrupted(reason);
      try {
        await receive(...frame);
        lastFrame = Date.now();
      } catch (error) {
        // Preserve the host error instead of returning a generic HTTP failure from the page.
        const message = error instanceof Error ? error.message : String(error);
        frameError = error instanceof RenderCancelled ? error : Error("Frame " + frame[2] + " at " + frame[1] + " fps: " + message);
        throw error;
      }
    });
    await page.addInitScript(value => {
      if (window !== window.top) return;
      (window as Window & { __scenotionRequest?: FrameRequest }).__scenotionRequest = value;
    }, request);
    await page.goto(url);
    await page.waitForFunction(
      () => !!document.body.dataset.render && document.body.dataset.render !== "running",
      undefined, { timeout: 0 },
    );
    const status = await page.evaluate(() => document.body.dataset.render);
    if (frameError) throw frameError;
    if (lightweight && status === "deferred") return true;
    if (status === "context-lost") throw new RenderInterrupted("Render browser lost its canvas");
    if (status !== "done") throw Error(status || "Rendering failed");
    return false;
  } catch (error) {
    if (frameError) throw frameError;
    if (interrupted) throw new RenderInterrupted(reason);
    if (error instanceof RenderInterrupted) throw error;
    throw reason ? Error(reason) : error;
  } finally {
    clearInterval(watchdog);
    await disconnect?.();
    await page.close().catch(() => {});
  }
}
