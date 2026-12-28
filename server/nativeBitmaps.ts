import type { Page } from "playwright-core";
import type { Studio } from "../src/narration/timeline";
import { compileNative } from "./nativeCompiler.ts";
import { resolveNative } from "./nativeMotion.ts";
import { deadline, installNativePage } from "./nativeRenderer.ts";
import { studio } from "./storage.ts";

// Only the controlled headless compositor has this bridge. Transfer a private port
// before installing any project code. The offline page has no opener or host bindings.
export async function bindNativeBitmaps(owner: Page, address: string, snapshot?: Studio) {
  const url = new URL(address);
  const project = snapshot?.script.project ?? url.searchParams.get("library") ?? url.pathname.split("/").pop()!;
  const pages = new Map<number, Page>();
  await owner.exposeBinding("__nativeOpen", async ({ page, frame }, id: number, body: unknown) => {
    if (page !== owner || frame !== owner.mainFrame() || owner.url() !== address || !Number.isSafeInteger(id))
      throw Error("Invalid compositor");
    const { scene, options } = await resolveNative(project, body, snapshot ?? studio);
    const compiled = await compileNative(scene);
    if (Array.isArray(compiled)) throw Error(JSON.stringify(compiled));
    if (pages.size >= 2) throw Error("Native compositor full");
    const [child] = await Promise.all([
      owner.waitForEvent("popup", { timeout: 3500 }),
      owner.evaluate(() => {
        const popup = window.open("about:blank", "_blank");
        if (!popup) throw Error("No isolated window");
        popup.opener = null;
        Object.assign(window, { __nativeChild: popup });
      }),
    ]);
    pages.set(id, child);
    child.once("close", () => pages.delete(id));
    try {
      const cdp = await owner.context().newCDPSession(child);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", {
        offline: true,
        latency: 0,
        downloadThroughput: 0,
        uploadThroughput: 0,
      });
      await child.routeWebSocket("**/*", (socket) => socket.close());
      await deadline(
        installNativePage(child, scene, compiled, options, [], async () => {
          await child.evaluate(() => {
            window.addEventListener(
              "message",
              (event) => {
                const port = event.ports[0];
                port.onmessage = async ({ data }) => {
                  try {
                    const draw = Reflect.get(window, "drawNative");
                    const result = await draw(data, true);
                    port.postMessage(result, [result.bitmap]);
                  } catch (e) {
                    port.postMessage({ error: String(e).slice(0, 500) });
                  }
                };
              },
              { once: true },
            );
          });
          await owner.evaluate((key) => {
            const target = Reflect.get(window, "__nativeChild") as Window;
            Reflect.deleteProperty(window, "__nativeChild");
            const take = Reflect.get(window, "__takeNativePort");
            if (!take) throw Error("Missing compositor port");
            const port = take(key);
            target.postMessage(null, "*", [port]);
          }, id);
        }),
        15000,
      );
    } catch (error) {
      await child.close().catch(() => {});
      throw error;
    }
  });
  await owner.exposeBinding("__nativeClose", async ({ page, frame }, id: number) => {
    if (page === owner && frame === owner.mainFrame())
      await pages
        .get(id)
        ?.close()
        .catch(() => {});
  });
}
