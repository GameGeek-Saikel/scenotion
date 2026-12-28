# Third-Party Notices

Seed Geometry includes a silent H.264 transcode and storyboard frames from
[Video Codec Test sunflower 1080p25.y4m.webm](https://commons.wikimedia.org/wiki/File:Video_Codec_Test_sunflower_1080p25.y4m.webm)
by Taurus Media Technik, listed on Wikimedia Commons under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
See the [asset record](content/seed-geometry/ASSETS.md) for the source checksum and processing steps.

Scenotion source is MIT. Direct dependencies:

| Package | Version | License |
| --- | --- | --- |
| `@cliff-format/core` | 0.3.0 | MIT |
| `@cliff-format/i18n` | 0.3.0 | MIT |
| `@jsquash/avif` | 2.1.1 | Apache-2.0 |
| `@jsquash/jpeg` | 1.6.0 | Apache-2.0 |
| `@jsquash/jxl` | 1.3.0 | Apache-2.0 |
| `@jsquash/webp` | 1.5.0 | Apache-2.0 |
| `fast-png` | 8.0.0 | MIT |
| `fflate` | 0.8.4 | MIT |
| `lucide-preact` | 1.96.0 | ISC |
| `marked` | 18.4.4 | MIT |
| `mediabunny` | 1.66.8 | MPL-2.0 |
| `@motion-canvas/core` | 3.17.2 | MIT |
| `@motion-canvas/2d` | 3.17.2 | MIT |
| `@motion-canvas/ffmpeg` | 3.17.2 | MIT |
| `@ffmpeg-installer/ffmpeg` | 1.1.0 | LGPL-2.1 |
| `ffmpeg-static` (optional) | 5.3.0 | GPL-3.0-or-later |
| `@ffprobe-installer/ffprobe` | 2.1.2 | LGPL-2.1 |
| `@modelcontextprotocol/sdk` | 1.32.3 | MIT |
| `playwright-core` | 1.66.1 | Apache-2.0 |
| `three` | 0.188.0 | MIT |
| `@types/three` | 0.188.0 | MIT |
| `zod` | 4.6.7 | MIT |
| `esbuild` | 0.28.2 | MIT |
| `semver` | 7.8.6 | ISC |
| `yauzl` | 3.4.0 | MIT |
| `@types/semver` | 7.8.0 | MIT |
| `@types/yauzl` | 3.4.0 | MIT |
| `bcp-47` | 3.0.1 | MIT |
| `iso-639-2` | 3.0.2 | MIT |
| `language-subtag-registry` | 0.4.2 | CC0-1.0 |
| `@scenotion/ui` (Motion Canvas UI fork) | 1.0.0-rc.1 | [MIT](./packages/scenotion-ui/LICENSE) for upstream code, [MIT](./packages/scenotion-ui/LICENSE.scenotion) for Scenotion modifications |
| `@motion-canvas/vite-plugin` | 3.17.2 | MIT |
| `@codemirror/language` | 6.13.1 | MIT |
| `@lezer/highlight` | 1.2.5 | MIT |
| `@lezer/javascript` | 1.5.8 | MIT |
| `@lezer/json` | 1.0.3 | MIT |
| `@lezer/python` | 1.1.22 | MIT |
| `diff` | 10.0.1 | BSD-3-Clause |
| `preact` | 11.3.0 | MIT |
| `vite` | 8.4.6 | MIT |
| `vitest` | 5.1.2 | MIT |
| `typescript` | 7.1.2 | Apache-2.0 |
| `@preact/signals` | 2.12.0 | MIT |
| `@types/node` | 26.6.12 | MIT |
| `clsx` | 2.1.1 | MIT |
| `highlight.js` | 11.13.0 | BSD-3-Clause |
| `sass` | 2.3.0 | MIT |
| `source-map-js` | 1.3.0 | BSD-3-Clause |
| `@typescript/typescript6` | 6.0.2 | Apache-2.0 |

The full graph is in `package-lock.json`. Run `npm run check:licenses` after
dependency changes. This inventory covers development and optional dependencies
across platforms. Review the actual files in each release separately.

## Transitive dependencies and bundled assets

- Scenotion uses the unmodified [Mediabunny 1.66.8 source](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz)
  for MP4 input. The package includes the Mozilla Public License 2.0 in `mediabunny/LICENSE`.

- Retain the MIT license in `three/LICENSE` when distributing Three.js
  (Copyright © 2010-2026 three.js authors).
- Two lockfile entries omit the license field. The installed license files identify
  `async@0.2.10` as MIT and `parse-cache-control@1.0.1` as BSD-3-Clause.
- Preserve the complete `lucide-preact/LICENSE` with redistributed icons. It includes
  the [MIT](https://opensource.org/license/mit) notice for icons derived from Feather.
- Review both licenses for `chroma-js` (BSD-3-Clause AND Apache-2.0) and
  attribution for `caniuse-lite` data (CC-BY-4.0) if included in an artifact.

### Additional lockfile review

The following entries are transitive dependencies outside the MIT, ISC,
BSD-2-Clause, BSD-3-Clause and Apache-2.0 metadata checks. Platform packages
appear even when npm skips them on the current machine. The Darwin ARM64
FFmpeg package links to a moving license file. Inspect that executable and its
corresponding source before shipping it.

| Package | Version | Lockfile license |
| --- | --- | --- |
| `@ffmpeg-installer/darwin-arm64` | 4.1.5 | https://git.ffmpeg.org/gitweb/ffmpeg.git/blob_plain/HEAD:/LICENSE.md |
| `@ffmpeg-installer/darwin-x64` | 4.1.0 | LGPL-2.1 |
| `@ffmpeg-installer/linux-arm64` | 4.1.4 | GPLv3 |
| `@ffmpeg-installer/linux-arm` | 4.1.3 | GPLv3 |
| `@ffmpeg-installer/linux-ia32` | 4.1.0 | GPLv3 |
| `@ffmpeg-installer/linux-x64` | 4.1.0 | GPLv3 |
| `@ffmpeg-installer/win32-ia32` | 4.1.0 | GPLv3 |
| `@ffmpeg-installer/win32-x64` | 4.1.0 | GPLv3 |
| `@ffprobe-installer/darwin-arm64` | 5.0.1 | LGPL-2.1 |
| `@ffprobe-installer/darwin-x64` | 5.1.0 | GPL-3.0 |
| `@ffprobe-installer/linux-arm64` | 5.2.0 | GPL-3.0 |
| `@ffprobe-installer/linux-arm` | 5.2.0 | GPL-3.0 |
| `@ffprobe-installer/linux-ia32` | 5.2.0 | GPL-3.0 |
| `@ffprobe-installer/linux-x64` | 5.2.0 | GPL-3.0 |
| `@ffprobe-installer/win32-ia32` | 5.1.0 | GPL-3.0 |
| `@ffprobe-installer/win32-x64` | 5.1.0 | GPL-3.0 |
| `async` | 0.2.10 | Reviewed manually |
| `chroma-js` | 2.4.2 | (BSD-3-Clause AND Apache-2.0) |
| `lightningcss-android-arm64` | 1.33.0 | MPL-2.0 |
| `lightningcss-darwin-arm64` | 1.33.0 | MPL-2.0 |
| `lightningcss-darwin-x64` | 1.33.0 | MPL-2.0 |
| `lightningcss-freebsd-x64` | 1.33.0 | MPL-2.0 |
| `lightningcss-linux-arm-gnueabihf` | 1.33.0 | MPL-2.0 |
| `lightningcss-linux-arm64-gnu` | 1.33.0 | MPL-2.0 |
| `lightningcss-linux-arm64-musl` | 1.33.0 | MPL-2.0 |
| `lightningcss-linux-x64-gnu` | 1.33.0 | MPL-2.0 |
| `lightningcss-linux-x64-musl` | 1.33.0 | MPL-2.0 |
| `lightningcss-win32-arm64-msvc` | 1.33.0 | MPL-2.0 |
| `lightningcss-win32-x64-msvc` | 1.33.0 | MPL-2.0 |
| `lightningcss` | 1.33.0 | MPL-2.0 |
| `parse-cache-control` | 1.0.1 | Reviewed manually |

## FFmpeg

The [intra-frame codec tables](editor/narration/intra/tables.ts) are distributed separately
under [LGPL 2.1 or later](editor/narration/intra/COPYING.LGPLv2.1). They contain the numerical
VLC, scan and quantization tables from `libavcodec/dnxhddata.c`, `libavcodec/proresdata.c`
and `libavcodec/proresenc_kostya.c` in [FFmpeg 8.0](https://ffmpeg.org/releases/ffmpeg-8.0.tar.xz).
Copyright attribution is preserved in the table source. To reproduce or replace the
tables, run `node scripts/codec-tables.mjs path/to/ffmpeg-8.0` and rebuild the editor.
This reference release is independent of the FFmpeg executable used for media processing.

`@motion-canvas/ffmpeg` uses `@ffmpeg-installer/ffmpeg`.

The editor's local media service prefers `SCENOTION_FFMPEG`. On Windows x64 the project installer
downloads the [Gyan FFmpeg 9.1 full build](https://www.gyan.dev/ffmpeg/builds/) and verifies the archive
before extracting FFmpeg, FFprobe and the accompanying license under `.cache`. These binaries are
excluded from the source package. If unavailable, the service uses the executable installed by
[`ffmpeg-static`](https://github.com/eugeneware/ffmpeg-static), then the installer package below.
The optional package downloads a platform build during installation. See the license and README
beside its executable for information about that build.

- `@ffmpeg-installer/ffmpeg` declares LGPL-2.1.
- The resolved Windows binary, `@ffmpeg-installer/win32-x64@4.1.0`, declares GPLv3.
- FFmpeg is called as an external process; it is not linked into Scenotion source.
- The Windows `@ffprobe-installer/win32-x64@5.1.0` binary declares GPL-3.0.
  The installed Windows `ffmpeg-static` executable ships with a GPLv3 text.
- Before distributing binaries, check each executable's build flags, license and
  corresponding source. The wrapper's metadata alone cannot identify the binary's
  license. See [FFmpeg's licensing guidance](https://ffmpeg.org/legal.html).

## Fonts and media

The theme references installed font families only.

The [CLIFF logo](https://github.com/cliff-format/cliff/tree/main/logos) is Copyright © 2026 CLIFF contributors.
The dark and light versions in `plugins/cliff` are distributed under the [MIT License](plugins/cliff/CLIFF-LICENSE.txt).

## Motion Canvas

Motion Canvas is MIT-licensed. Scenotion is independent and not affiliated with it.

## Motion Canvas UI fork

`packages/scenotion-ui` is a targeted fork of `@motion-canvas/ui@3.17.2`.

- Upstream license: MIT, Copyright (c) 2022 motion-canvas.
- The upstream `LICENSE` is kept in the package.
- Modifications: the editor timeline gains a Scenotion narration lane; the package name and build setup are changed.
- `packages/scenotion-ui/NOTICE.md` records the fork base and maintenance rules.
