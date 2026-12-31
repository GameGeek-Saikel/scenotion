<h1 align="center">
  <img src="./docs/assets/banner-scenotion.svg" alt="Scenotion — Multilingual video editor" width="100%">
</h1>

<p align="center">
  <a href="./README.md">简体中文</a> · <strong>English</strong>
</p>

<p align="center">
  <a href="#start-editing">Quick start</a> ·
  <a href="#seed-geometry">Sample project</a> ·
  <a href="#common-tasks">Guides</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="./CHANGELOG.md#english">Changelog</a>
</p>

**Scenotion** is a local video editor built on Motion Canvas. Cut a video once, then switch languages to review each version’s narration, captions, motion graphics and cover. You can also swap footage and transitions for a specific region.

![Scenotion’s video workspace at 00:04 in Seed Geometry, with the media bin, English preview, inspector and multitrack timeline](./docs/assets/timeline-en-US.png)

Scenotion is an independent project with no affiliation to Motion Canvas.

## Start editing

Use Node.js 22 (22.12+), 24, or 26 and later, npm 10 or later, and Chrome or Edge.

### Install from npm

Use `latest` for everyday editing. To test another version, choose a channel with a published release.

| Channel | Install command | Typical version |
| --- | --- | --- |
| Default | `npm install -g @gamegeek-saikel/scenotion@latest` | Stable release |
| Testing | `npm install -g @gamegeek-saikel/scenotion@beta` | Beta |
| Experimental | `npm install -g @gamegeek-saikel/scenotion@alpha` | Alpha |

Maintainers select the channel at release time. Check the installed version before starting the editor. The stable release reports `1.0.1` without an `-rc` suffix.

~~~bash
scenotion --version
scenotion start
~~~

The first start needs an internet connection. The launcher extracts the bundled source into `~/.scenotion/runtime/`, installs locked dependencies and builds the UI. Subsequent starts reuse that installation.

Each time you run `scenotion start`, the editor opens in your default browser once the server is ready. Press **Ctrl+C** to stop the service.

### Run from Git

~~~bash
git clone git@github.com:GameGeek-Saikel/scenotion.git
cd scenotion
npm ci
npm run serve
~~~

### Open a project

1. If the editor doesn't open automatically, open the URL that Vite prints in your browser. To follow the [sample walkthrough](#seed-geometry), open **Seed Geometry**. To edit your own footage, create a project or import a folder and continue below.
2. In **Project media**, import a video and click its source monitor icon. Press **I** and **O** to mark the range, then choose **Insert** or **Overwrite**.
3. Select a clip on the timeline. Press **T** to trim adjacent clips or **A** to return to the selection tool. Press **Shift+K** to edit the keyframe curve.
4. Open the delivery page, choose the language, range and format, and add the job to the queue.

The editor defaults to Simplified Chinese. With the interface language plugin enabled, use the language menu in the project library toolbar to select one of ten built-in languages. In Arabic, the timeline and preview seek bar advance from right to left. The preview has its own video language selector. To preview a Chinese video in English, append `?ui=en-US&locale=zh-CN` to a project URL that supports Chinese.

## Seed Geometry

Open **Seed Geometry** in the project library to work on an editable copy. The 3:36 film follows the spirals of a sunflower through 24 storyboard shots, from macro footage to editable 3D scenes, equations and animated code. [Sample assets and CC0 terms](./content/seed-geometry/ASSETS.md) · [Shot-by-shot guide](./docs/seed-geometry.md)

### One cut, two voice tracks

Pause at **00:04** and switch the preview language between English and Chinese. Watch the title and captions change, then replay the opening in each language. The shot lasts nine seconds. Both recordings start 0.30 seconds in, but the English narration ends about a second earlier.

![The first shot with alternate narration waveforms. English lasts 4.92 seconds and Mandarin lasts 6.03 seconds. The playhead marks four seconds.](./docs/assets/seed-geometry.svg)

### Grade a shot

At **00:21**, open **Color** and select the V1 clip that starts at **00:18**. Bypass the **Honey** node to compare the yellow petals and the shadows around the bee. Both language versions share the grade.

![Color workspace showing the bee close-up, three grading nodes, color wheels, curves and waveform](./docs/assets/color-en-US.png)

| [Script and storyboard](./docs/storyboard.md) | [Cover designer](./docs/cover.md) |
| --- | --- |
| [![Bilingual draft, first shot and storyboard thumbnails](./docs/assets/script-en-US.png)](./docs/assets/script-en-US.png) | [![Linked English cover with separate text and sunflower layers](./docs/assets/cover-en-US.png)](./docs/assets/cover-en-US.png) |
| Select a shot to compare its reference frame with the source footage. | Switch languages to compare the linked titles and subtitles in the same layout. |

To keep an existing edit and explore the latest sample, open the project card menu and choose **New copy from built-in sample**.

## Common tasks

These guides are in Simplified Chinese.

| Task | Guide |
| --- | --- |
| Connect an external AI client | [MCP, context and permissions](./docs/ai.md) |
| Write, compile and debug project-local Motion Canvas TSX | [Native motion through MCP](./docs/ai.md#原生-motion-canvas-代码) |
| Create, move, or back up a project | [Project storage and migration](./docs/projects.md) |
| Draft scripts, plan shots and pin references | [Script and storyboard](./docs/storyboard.md) |
| Design layered covers for multiple languages and aspect ratios | [Cover designer](./docs/cover.md) |
| Edit footage, motion graphics, and linked audio | [Timeline controls](./docs/narration.md#时间轴工具栏) and [keyboard shortcuts](./docs/narration.md#时间轴快捷键) |
| Create reusable 3D, equation and algorithm animations | [Project motions and TypeScript API](./docs/motion.md) |
| Grade a clip or the entire timeline | [Color management, nodes and scopes](./docs/grading.md) |
| Adjust a whole video track or the final composite | [Video tracks and bus](./docs/narration.md#调整视频轨道和视频总线) |
| Add captions, record narration, and mix audio | [Editing and narration](./docs/narration.md) |
| Translate the interface or link regional media | [CLIFF localization](./docs/localization.md) |
| Choose codecs, export captions, or deliver separate clips | [Delivery settings](./docs/narration.md#导出) |
| Customize the UI or replace the workspace | [Plugin tutorial](./docs/plugin-tutorial.md) and [plugin management](./docs/plugins.md) |

## Architecture

The browser runs the workspace and previews Motion Canvas scenes. A local Node.js service reads and saves projects, processes media with FFmpeg and manages the render queue. Plugins can extend the editor, the service or both.

![The browser editor communicates with the local service, which reads and writes the project folder. Plugins extend both sides.](./docs/assets/architecture.svg)

### Repository layout

| Directory | Responsibility |
| --- | --- |
| [src/narration](./src/narration) | Timeline model, media edits, narration, and delivery settings |
| [src/plugins](./src/plugins) | Plugin manifests, dependency resolution, and SDK |
| [plugins](./plugins) | Bundled plugins for editing, localization, hardware acceleration and format support |
| [editor](./editor) | Workspace, editing commands, plugin loading, and localization |
| [server](./server) | Local storage, media processing, plugin validation, and rendering |
| [packages/scenotion-ui](./packages/scenotion-ui) | Motion Canvas UI fork |
| [plugins/code/src/core](./plugins/code/src/core) and [src/scenes](./src/scenes) | Code animations and scenes |
| [tests](./tests) and [scripts](./scripts) | Unit tests, browser tests, and development tools |

## Develop and test

Run `npm test -- --list` to see available modules. Separate names with spaces, as in `npm test -- localization plugins`. The selected modules share one UI build. The runner skips duplicate names.

| Command | Purpose |
| --- | --- |
| `npm run serve` | Start the editor and local project service |
| `npm run check` | Type-check scenes and shared modules |
| `npm test` | Run unit tests and check module dependencies, documentation links, and commands |
| `npm test -- tests/transitions.test.ts` | Run one unit test file |
| `npm test -- watch` | Rerun affected unit tests when files change |
| `npm test -- types` | Type-check the editor, server, example plugins, and tests |
| `npm test -- localization` | Test language selection, CLIFF import, and plugin recovery in a temporary project |
| `npm test -- source-proxy proxy-playback` | Check proxy generation, cache reuse, and frame-accurate seeking after playback |
| `npm test -- fast-export render-recovery delivery` | Check fast exports, recovery after an interruption, and the delivery queue |
| `npm test -- release` | Run every integration suite in sequence, including time-consuming video exports |
| `npm run check:licenses` | Compare license notices with the lockfile |
| `npm run build` | Build the UI fork, check types, and generate the production bundle |

Use the [editing test guide](./docs/narration.md#按改动选择测试) to select modules for media changes. To compare performance, follow the [preview proxy benchmarks](./docs/preview-benchmark.md#复现素材代理测试) or [video export benchmarks](./docs/export-benchmark.md#复现). These guides are in Chinese.

## Project entries

The sample uses `src/projects/seed-geometry.ts`. Blank projects use `src/projects/footage.ts`.

The sample stores four TSX scenes in the project. Use the `native_motion` MCP tool with `action: "debug"` to inspect `relief` at 00:27 or `orbit` at 03:00. Supply scene-relative times such as `[1, 5]`. The offline renderer reports the active backend and, when available, WebGPU adapter details. Run `node scripts/benchmark-native.mjs` to [compare frame transfer paths](./docs/preview-benchmark.md#原生动效单帧测速).

## Code API

~~~tsx
const code = createRef<Code>();
const transition = createCodeTransition("smooth");

view.add(
  <CodeStage
    codeRef={code}
    code={before}
    nextCode={after}
    transition={transition}
    filename="resolver.ts"
    language="ts"
    focus={lines(5, 6)}
  />,
);

yield* transition.play();
~~~

- `CodeStage` handles one `nextCode` target per transition.
- Annotations created with `createCodeAnnotations(code)` follow line edits. Standalone annotations keep their original positions.
- The code viewport scrolls vertically and clips long lines. See the [syntax highlighters](./plugins/code/src/core/highlight.ts) for supported languages.

## Generate a review video

To make a silent 720p review copy, install `ffmpeg` on your command path. Replace the input path with the path to your rendered MP4.

~~~bash
npm run review -- "output/Seed Geometry.mp4" seed-geometry
~~~

The script writes `reviews/seed-geometry-720p.mp4`. Use the original render for audio.

## Maintenance guides

- [Scenotion 1.0.0 release notes and plugin compatibility (Chinese)](./docs/release-1.0.0.md)
- [Editing backlog and acceptance criteria (Chinese)](./TODO.md)
- [Editing workflows and shortcuts (Chinese)](./docs/resolve-comparison.md)
- [Plugin host maintenance (Chinese)](./docs/plugin-maintenance.md)
- [Contributing](./CONTRIBUTING.en.md) and [UI fork](./docs/ui-fork.en.md)
- [Video and audio transitions](./docs/effects.md) and [example effects pack](./examples/plugins/iris)
- [Scene localization](./docs/i18n.en.md) and [code transition presets](./docs/transitions.en.md)
- [Technical video requirements](./docs/requirements.en.md) and [workflow support](./docs/parity.en.md)
- [Assets and fonts](./docs/assets.en.md) and [third-party notices](./THIRD_PARTY_NOTICES.md)

## License

Scenotion uses [MIT](./LICENSE).
Run `npm run check:licenses` to compare the third-party inventory with the lockfile.
The upstream Motion Canvas UI code retains its [MIT license](./packages/scenotion-ui/LICENSE).
See [third-party notices](./THIRD_PARTY_NOTICES.md) for other components.

Copyright (c) 2026 Saikel-Orado-Liu aka GameGeek-Saikel.
