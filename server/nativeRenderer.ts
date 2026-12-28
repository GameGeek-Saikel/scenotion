import { build } from "esbuild";
import { createRequire } from "node:module";
import type { Browser, BrowserContext, Page } from "playwright-core";
import type { NativeMotion } from "../src/motion/schema";
import { compileNative, fingerprint, runtimeDiagnostic, type Diagnostic, type Compiled } from "./nativeCompiler.ts";

export type Options = {
  project: string;
  width: number;
  height: number;
  fps: number;
  locale: string;
  variables: Record<string, string | number>;
};
type Adapter = { vendor: string; architecture: string; fallback: boolean };
type Frame = { png: string; avc?: string; frame: number; frames: number; backend: string; adapter?: Adapter };
type Result = { frames: Frame[]; diagnostics: Diagnostic[]; logs: string[] };
type Session = {
  browser: Browser;
  context: BrowserContext;
  render: (frame: number, live: boolean) => Promise<Frame>;
  logs: string[];
};
let runtime: Promise<string> | undefined;

async function bundle() {
  const result = await build({
    entryPoints: ["server/nativeStage.mjs"],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "ScenotionStage",
    minify: true,
    target: "es2022",
    tsconfigRaw: { compilerOptions: { experimentalDecorators: true, useDefineForClassFields: false } },
  });
  return result.outputFiles[0].text;
}

export function deadline<T>(job: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    job,
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(Error("Native motion timed out. Check unbounded loops and pending resources.")),
        ms,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

export async function installNativePage(
  page: Page,
  scene: NativeMotion,
  compiled: Compiled,
  options: Options,
  logs: string[],
  connect?: () => Promise<void>,
) {
  const lib = await (runtime ??= bundle().catch((error) => {
    runtime = undefined;
    throw error;
  }));
  page.on("dialog", (dialog) => {
    void dialog.dismiss().catch(() => {});
  });
  const record = (text: string) => {
    if (logs.length < 24) logs.push(text.slice(0, 512));
  };
  page.on("console", (event) => record(event.type() + ": " + event.text()));
  page.on("pageerror", (error) => record("error: " + error.message));
  // The secure document exists only in memory. The single navigation never touches DNS or TLS.
  const url = "https://native.scenotion.invalid/";
  let first = true;
  await page.route("**/*", (route) => {
    const request = route.request();
    if (!first || request.url() !== url || !request.isNavigationRequest()) return route.abort();
    first = false;
    return route.fulfill({
      status: 200,
      contentType: "text/html",
      headers: {
        "Content-Security-Policy":
          "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'",
        "Referrer-Policy": "no-referrer",
      },
      body: "<!doctype html><body></body>",
    });
  });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  if (!(await page.evaluate(() => !navigator.onLine && !window.opener && window.origin === "null")))
    throw Error("Expected isolated offline document");
  await connect?.();
  const { width, height, locale, fps, variables } = options;
  const config = {
    width,
    height,
    locale,
    fps,
    variables,
    requires: scene.requires ?? [],
    duration: scene.duration,
  };
  await page.evaluate(
    "(()=>{" + lib + "\n;globalThis.prepareNative=ScenotionStage.stage(" + JSON.stringify(config) + ");})();",
  );
  await page.evaluate(
    "globalThis.prepareNative(function(module,exports,require){\n" +
      compiled.script +
      "\n})\n//# sourceURL=native-motion.js",
  );
}

// Run author code in a separate offline browser, never in Node, Vite, the editor or the export page.
async function launch(scene: NativeMotion, compiled: Compiled, options: Options, logs: string[], reuse?: Browser) {
  const { chromium } = createRequire(import.meta.url)("playwright-core") as typeof import("playwright-core");
  const browser = reuse?.isConnected()
    ? reuse
    : await chromium.launch({
        ...(process.env.SCENOTION_BROWSER
          ? { executablePath: process.env.SCENOTION_BROWSER }
          : { channel: process.platform === "win32" ? "msedge" : "chrome" }),
        chromiumSandbox: true,
        timeout: 12000,
        args: [
          "--disable-background-networking",
          "--disable-extensions",
          "--disable-sync",
          "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
          "--host-resolver-rules=MAP * ~NOTFOUND",
        ],
      });
  try {
    return await deadline(
      (async () => {
        const context = await browser.newContext({
          offline: true,
          serviceWorkers: "block",
          acceptDownloads: false,
          permissions: [],
        });
        await context.route("**/*", (route) => route.abort());
        await context.routeWebSocket("**/*", (socket) => socket.close());
        const page = await context.newPage();
        context.on("page", (popup) => {
          void popup.close().catch(() => {});
        });
        await installNativePage(page, scene, compiled, options, logs);
        async function render(frame: number, live: boolean) {
          const result = await deadline(
            page.evaluate<Frame>("globalThis.drawNative(" + frame + ",false," + live + ")"),
            8000,
          );
          if (
            !(
              (live &&
                typeof result?.avc === "string" &&
                result.avc.length < 8 * 1024 * 1024 &&
                result.avc.length > 8) ||
              (typeof result?.png === "string" &&
                result.png.length <= 96 * 1024 * 1024 &&
                result.png.startsWith("iVBORw0KGgo"))
            ) ||
            !Number.isSafeInteger(result.frame) ||
            !Number.isSafeInteger(result.frames) ||
            !["WebGPU", "WebGL 2", "Canvas2D"].includes(result.backend)
          )
            throw Error("Invalid native motion response");
          const info = result.adapter;
          const adapter =
            info && typeof info.vendor === "string" && typeof info.architecture === "string"
              ? {
                  vendor: info.vendor.slice(0, 64),
                  architecture: info.architecture.slice(0, 64),
                  fallback: !!info.fallback,
                }
              : undefined;
          return {
            png: result.png ?? "",
            avc: live ? result.avc : undefined,
            frame: result.frame,
            frames: result.frames,
            backend: result.backend,
            adapter,
          };
        }
        return { browser, context, render, logs };
      })(),
      15000,
    );
  } catch (error) {
    await browser.close().catch(() => {});
    throw error;
  }
}

// Thumbnail seeks must not evict the active picture or hold up a cut.
// Only the browser process is reusable across scenes. Each scene gets a fresh offline context.
class RenderQueue {
  private sessions = new Map<string, Session>();
  private tail = Promise.resolve();
  private idle?: ReturnType<typeof setTimeout>;

  private capacity: number;

  constructor(capacity: number) {
    this.capacity = capacity;
  }

  async close() {
    clearTimeout(this.idle);
    const browsers = new Set([...this.sessions.values()].map((session) => session.browser));
    this.sessions.clear();
    await Promise.all([...browsers].map((browser) => browser.close().catch(() => {})));
  }

  submit(scene: NativeMotion, options: Options, times: number[], draft: boolean, live: boolean) {
    const job = this.tail.then(() => this.run(scene, options, times, draft, live));
    this.tail = job.then(
      () => {},
      () => {},
    );
    return job;
  }

  private async run(
    scene: NativeMotion,
    options: Options,
    times: number[],
    draft: boolean,
    live: boolean,
  ): Promise<Result> {
    const compiled = await compileNative(scene);
    const frames: Frame[] = [];
    const logs: string[] = [];
    if (Array.isArray(compiled)) return { frames, logs, diagnostics: compiled };
    clearTimeout(this.idle);
    let seconds = times[0];
    const key = JSON.stringify([options, fingerprint(scene)]);
    let session = this.sessions.get(key);
    this.sessions.delete(key);
    try {
      if (!session) {
        // Offline contexts own their pages and module globals. Share the GPU process.
        let reuse: Browser | undefined = this.sessions.values().next().value?.browser;
        if (this.sessions.size >= this.capacity) {
          const oldest = this.sessions.keys().next().value!;
          const prior = this.sessions.get(oldest)!;
          this.sessions.delete(oldest);
          try {
            await deadline(prior.context.close(), 2000);
            reuse = prior.browser;
          } catch {
            await prior.browser.close().catch(() => {});
            this.sessions.clear();
            reuse = undefined;
          }
        }
        session = await launch(scene, compiled, options, logs, reuse);
      }
      for (const t of times) {
        seconds = t;
        frames.push(await session.render(Math.max(0, Math.floor(t * options.fps + 1e-6)), live));
      }
      if (!draft) this.sessions.set(key, session);
      return { frames, logs: session.logs.slice(), diagnostics: [] };
    } catch (error) {
      await this.close();
      return {
        frames,
        logs: session?.logs.slice() ?? logs,
        diagnostics: [runtimeDiagnostic(error, compiled, scene, seconds)],
      };
    } finally {
      if (session && !this.sessions.has(key)) await session.browser.close().catch(() => {});
      if (this.sessions.size) {
        this.idle = setTimeout(() => void this.close(), 20000);
        this.idle.unref();
      }
    }
  }
}

const picture = new RenderQueue(2);
const posters = new RenderQueue(1);
const drafts = new RenderQueue(1);

export async function closeNativeRenderers() {
  await Promise.all([picture.close(), posters.close(), drafts.close()]);
}

export function renderNative(scene: NativeMotion, options: Options, times: number[], draft = false, live = false) {
  const queue = draft ? drafts : Math.max(options.width, options.height) <= 256 ? posters : picture;
  return queue.submit(scene, options, times, draft, live);
}
