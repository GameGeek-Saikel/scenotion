import { mkdir, mkdtemp } from "node:fs/promises";
import path from "node:path";
import { createServer } from "vite";

/** Use the editor's binary selection and codec arguments without starting an HTTP server. */
export async function loadPreviewTools() {
  const server = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, watch: null },
  });
  try {
    const { ffmpeg, ffprobe, frameSyncArgs } = await server.ssrLoadModule("/server/media.ts");
    const { intermediateArgs, vulkanArgs } = await server.ssrLoadModule("/server/previewCodec.ts");
    return { ffmpeg, ffprobe, frameSyncArgs, intermediateArgs, vulkanArgs };
  } finally {
    await server.close();
  }
}

/** A cold editor load may compile dependencies. Keep ordinary UI action deadlines short. */
export function setPageTimeouts(page, actionMs) {
  page.setDefaultTimeout(actionMs);
  page.setDefaultNavigationTimeout(60000);
}

/** Each browser suite runs in its own Node process. Set paths before Vite loads the project. */
export async function testDirectory(suite) {
  await mkdir(".cache", { recursive: true });
  const root = await mkdtemp(path.resolve(".cache", suite + "-"));
  process.env.SCENOTION_DATA_DIR = root;
  // Timeline fixtures start without the sample edit. Library tests install the full seed.
  if (["video", "studio", "video-tracks", "tracks", "grading", "appearance"].includes(suite)) process.env.SCENOTION_EMPTY_SAMPLE = "1";
  process.env.SCENOTION_OUTPUT_DIR = path.join(root, "output");
  console.log(root);
  return root;
}

export async function startTestServer(root, port, { hmr = false, define } = {}) {
  const host = "127.0.0.1";
  const server = await createServer({
    define,
    server: { host, port: Number(process.env.SCENOTION_TEST_PORT ?? port), hmr },
    cacheDir: process.env.SCENOTION_TEST_VITE_CACHE ?? path.join(root, "vite"),
    logLevel: "error",
  });
  try {
    await server.listen();
  } catch (error) {
    // Windows may reserve a range of ports even when no process is listening.
    if (error.code !== "EACCES" || process.env.SCENOTION_TEST_PORT) throw error;
    await server.listen(0);
  }
  // Vite can choose a different port if another suite is using the preferred one.
  const boundPort = server.httpServer.address().port;
  return { server, port: boundPort, origin: "http://" + host + ":" + boundPort };
}
