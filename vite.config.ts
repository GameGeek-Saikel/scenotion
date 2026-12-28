import { sampleProject } from "./src/narration/sample.ts";
import { bundledMotions } from "./src/plugins/catalog.ts";
import { baseUi, pluginUi, uiCatalogPaths } from "./server/baseUi.ts";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, normalizePath } from "vite";
import motionCanvasModule from "@motion-canvas/vite-plugin";
import ffmpegModule from "@motion-canvas/ffmpeg";
import { narrationPlugin } from "./server/narration.ts";

type Interop<T> = T | { default: T };

function interop<T>(module: Interop<T>): T {
  return (module as { default?: T }).default ?? (module as T);
}

const motionCanvas = interop(motionCanvasModule);
const ffmpeg = interop(ffmpegModule);

// Motion Canvas resolves the editor in Node and uses the same path in generated imports.
const editorEntry = normalizePath(fileURLToPath(new URL("./editor/main.ts", import.meta.url)));
const uiDirectory = fileURLToPath(new URL("./packages/scenotion-ui", import.meta.url));

const libraryProjects = ["./src/projects/" + sampleProject.id + ".ts"];

const projects = [...libraryProjects, "./src/projects/footage.ts"];

// Motion Canvas 3.17 supplies Vite 5 build options. Preserve its entry points and server hooks.
function adaptMotionCanvas(plugin: import("vite").Plugin): import("vite").Plugin {
  if (plugin.name !== "motion-canvas:project" || typeof plugin.config !== "function") return plugin;
  const configure = plugin.config;
  return {
    ...plugin,
    async config(config, env) {
      const legacy = await configure.call(this, config, env);
      if (!legacy) return;
      const { esbuild, build, ...rest } = legacy;
      const { rollupOptions, ...output } = build ?? {};
      return {
        ...rest,
        build: { ...output, target: "es2022", rolldownOptions: rollupOptions },
        oxc: { jsx: { runtime: "automatic", importSource: "@motion-canvas/2d/lib" } },
      };
    },
  };
}

export default defineConfig({
  define: {
    __SCENOTION_BASE_UI__: JSON.stringify(baseUi),
    __SCENOTION_PLUGIN_UI__: JSON.stringify(pluginUi),
    __SCENOTION_PROJECTS__: JSON.stringify(
      libraryProjects.map((file) => {
        const url = file.slice(2, -3);
        const { name } = JSON.parse(readFileSync(file.slice(0, -3) + ".meta", "utf8"));
        return { url, name: name ?? url.split("/").pop() };
      }),
    ),
  },
  // Load project and index dependencies together so both pages share one Preact instance.
  optimizeDeps: {
    include: [
      "@motion-canvas/core",
      // Standalone motion clips share the editor's playback and time event classes.
      "@motion-canvas/core/lib/scenes/timeEvents",
      "@motion-canvas/2d",
      "@motion-canvas/2d/lib/jsx-dev-runtime",
      "three",
      "three/webgpu",
      "zod",
      "@motion-canvas/ffmpeg/lib/client",
      "diff",
      "@codemirror/language",
      "@lezer/highlight",
      "@lezer/javascript",
      "@lezer/json",
      "@lezer/python",
      "lucide-preact",
      "semver",
      "marked",
      "mediabunny",
      "fast-png",
      "fflate",
      "wasm-feature-detect",
      "bcp-47",
      "preact/compat",
      "preact/hooks",
      "@preact/signals",
      // Convert the ICU formatter’s CommonJS dependencies without preloading CLIFF.
      "@messageformat/icu-messageformat-1",
      "messageformat",
    ],
    exclude: ["@cliff-format/core", "@cliff-format/i18n", "@jsquash/avif", "@jsquash/jpeg", "@jsquash/jxl", "@jsquash/webp"],
  },
  resolve: {
    alias: [
      {
        find: /^@motion-canvas\/ui$/,
        replacement: uiDirectory,
      },
      {
        find: "@scenotion/ui",
        replacement: uiDirectory,
      },
    ],
  },
  plugins: [
    {
      name: "scenotion-ui-catalog",
      apply: "serve",
      configResolved(config) {
        // Both the fallback catalog and Motion Canvas's HTML template are read at startup.
        config.configFileDependencies.push(
          ...uiCatalogPaths.map(normalizePath),
          normalizePath(fileURLToPath(new URL("./editor/editor.html", import.meta.url))),
        );
      },
    },
    // The generated project module runs before the editor knows the project selection.
    // Keep only a scene name until the matching plugin has been activated.
    {
      name: "scenotion-deferred-scenes",
      apply: "serve",
      enforce: "pre",
      resolveId(source, importer) {
        const name = /\/([^/]+)\?scene$/.exec(source)?.[1];
        if (importer?.includes("/src/projects/") && name && bundledMotions.includes(name))
          return "\0scenotion-scene:" + name;
      },
      load(id) {
        if (!id.startsWith("\0scenotion-scene:")) return;
        const name = id.slice(id.indexOf(":") + 1);
        return 'import fallback from "/src/scenes/Footage.tsx?scene"; export default {...fallback, name:' + JSON.stringify(name) + '};';
      },
    },
    motionCanvas({
      editor: editorEntry,
      output: process.env.SCENOTION_OUTPUT_DIR || "./output",
      project: projects,
    }).map(adaptMotionCanvas),
    ffmpeg(),
    narrationPlugin(),
  ],
  server: {
    watch: {
      ignored: [
        // Test output and Vite caches can contain thousands of generated files.
        "**/.cache/**",
        "**/*.tmpdir/**",
        "**/.*.tmpdir/**",
        "**/*.tmp",
        "**/voiceover/**",
        "**/content/narration/**",
        "**/output/**",
      ],
    },
  },
});
