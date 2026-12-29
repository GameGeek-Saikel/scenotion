# Motion Canvas UI Fork

This package is a targeted fork of Motion Canvas UI.

- Upstream: @motion-canvas/ui
- Upstream version: 3.17.2
- Upstream license: MIT
- Source: https://github.com/motion-canvas/motion-canvas
- Copyright (c) 2022 motion-canvas

The upstream Motion Canvas UI code retains its [MIT license](./LICENSE).
Scenotion's modifications use [MIT](./LICENSE.scenotion).
Keep both license files with this package.

## Modifications

- Adapted timeline scrolling, selection, labels, and waveform rendering for right-to-left layouts.
- Switched to Vite 8 for bundling and TypeScript 7 for declaration output.

- Renamed to @scenotion/ui and built as a local package.
- Added a timeline extension for paired caption and voice tracks.
- Exposed the preview stage, project data type and waveform component to Scenotion.
- Accepted a custom workspace component under the existing application providers.
- Exported the upstream editor and project selector for appearance fallback.
- Added optional actions to the project list header and editor sidebar.
- Pointed project selection to the root from nested project URLs.
- Used the Scenotion logo in both layouts and the Scenotion name in the page title.
- Removed remote font imports. The UI resolves fonts locally.
- Adjusted the initial scroll position and height for bilingual clips.
- Build declarations are emitted with upstream type diagnostics silenced; the
  Scenotion editor typecheck is the gate for our own code.

## Maintenance

The local `@scenotion/ui` package follows the Scenotion application version.
Scenotion 1.0.0 uses the upstream Motion Canvas UI 3.17.2 base listed above.

Keep this fork small. Record every local change in commit history and update this
file when the upstream base or modifications change. Rebase deliberately on Motion
Canvas upgrades; do not let the fork drift silently.
