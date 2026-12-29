import { availableParallelism } from "node:os";
import { baseUi, pluginUi } from "./server/baseUi.ts";
import { defineConfig } from "vitest/config";

export default defineConfig({
  define: {
    __SCENOTION_BASE_UI__: JSON.stringify(baseUi),
    __SCENOTION_PLUGIN_UI__: JSON.stringify(pluginUi),
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Windows workers compete with FFmpeg and the TypeScript compiler for CPU and file handles.
    ...(process.platform === "win32" && { maxWorkers: Math.min(3, availableParallelism()) }),
  },
});
