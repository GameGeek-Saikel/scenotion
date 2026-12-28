# Motion Canvas UI fork

[简体中文](./ui-fork.md) · **English**

[packages/scenotion-ui](../packages/scenotion-ui) tracks `@motion-canvas/ui` 3.17.2. The package retains the upstream [MIT license](../packages/scenotion-ui/LICENSE) and records local changes in the [fork notice](../packages/scenotion-ui/NOTICE.md).

## Module responsibilities

- The fork exposes a workspace entry point, `PreviewStage`, and `NarrationWaveform`. The scene graph plugin uses the same Preact contexts.
- The [workspace components](../editor/workspace/Workspace.tsx) select the project browser and editor. When the appearance plugin is disabled, they pass the plugin button to the native project list header (`headerActions`) and editor sidebar (`navigationActions`).
- The [workspace](../editor/workspace) owns the media library, preview controls, track groups, and gestures. [Shared timeline code](../src/narration) maps script, video, and audio times.

## Build compatibility

Vite runs the Motion Canvas project loader and the Scenotion development server in one process. It also bundles the UI library and production scenes. This lets scene edits use hot updates without rebuilding the entire application.

Use Node.js 22.12+ on the 22.x line, 24.x, or 26+ and npm 10 or later. Run `npm ci` at the repository root.

- Motion Canvas 3.17.2 declares Vite 4 and 5 support. The root npm override selects Vite 8. The adapter in [vite.config.ts](../vite.config.ts) translates the project build target, bundler options, and scene JSX settings. The UI uses Preact's JSX runtime separately.
- The Vite peer override selects Sass 2. Recheck both overrides when upgrading upstream packages.
- TypeScript 7 checks the application and emits UI declarations. The CLIFF extractor and native scene compiler use the TypeScript 6 JavaScript API for syntax trees.

After changing these integrations, run `npm run build`, `npm test -- types`, `npm test -- unit`, and `node scripts/tests/test-localization.mjs`. The browser test requires Chrome or Edge.

Keep explicit file extensions on relative imports reachable from the Vite and Vitest configs. Use erasable TypeScript syntax in those modules so Node can load them directly. On Node 26, run `npm exec -- vite build --configLoader native` to verify native config loading and `node scripts/tests/test-motion.mjs` to test preview and video export.

## Build the fork

Run `npm run build:ui` from the repository root. Vite writes the generated files to `packages/scenotion-ui/dist`. Both `npm run serve` and `npm run build` run this step automatically.

## Maintenance

- Record upstream base version and modifications in NOTICE.md and commit history.
- Prefer editor components and custom nodes for changes that fit the existing entry points.
- Rebase deliberately on Motion Canvas upgrades. Do not let the fork drift silently.
- Preserve the [upstream MIT license](../packages/scenotion-ui/LICENSE) and ship
  [MIT](../packages/scenotion-ui/LICENSE.scenotion) with Scenotion's modifications.
