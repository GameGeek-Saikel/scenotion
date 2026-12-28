# Technical video workflow support

[简体中文](./parity.md) · **English**

Use this matrix to check which technical video tasks Scenotion supports. For timeline controls, see the [editing comparison](./resolve-comparison.md). The [requirements baseline](./requirements.en.md) records goals and acceptance criteria.

The reference versions for the original comparison were Motion Canvas 3.17.2, Remotion 4.0.539, and Code Hike 1.1.0. Status refers to the workflow in Scenotion. **Partial** means the notes identify a remaining limitation.

## Reference journeys

| Journey | Source | What must work |
| --- | --- | --- |
| J1 | Remotion | Composition, sequence/series, props, media, render |
| J2 | Code Hike | Code block, focus, annotations, multi-step story, diff |
| J3 | Scenotion | Record and align voiceover inside the project |
| J4 | Scenotion | Switch locales, render both versions |
| J5 | Science video | Equations, paper layout, diagrams, algorithm traces |

## Matrix

### Remotion-oriented capabilities

| Capability | Status | Notes |
| --- | --- | --- |
| Scenes, time, frame-accurate playback | Supported | [Workspace tests](../scripts/tests/test-workspace.mjs) check frame navigation and edit ranges. |
| Sequence, series, wait, transitions | Supported | See [Seed Geometry](../src/projects/seed-geometry.ts) and [transition presets](./transitions.en.md). |
| Props / project variables | Partial | Motion Canvas variables exist; CLI/UI are planned |
| Images, video, SVG, paths | Supported | Motion Canvas nodes |
| Audio | Supported | [Mix narration, linked streams, and tracks](./narration.md#调音台与全局预设). [Delivery](./narration.md#音频和字幕) supports separate stems and embedded tracks in compatible containers. |
| Captions | Supported | Edit and bind cues, render captions, or deliver sidecar files. See [delivery tests](../scripts/tests/test-delivery.mjs). |
| Regional versions | Supported | [CLIFF import](./localization.md) links localized text and media. [Video tests](../scripts/tests/test-video.mjs) render separate language versions. |
| 3D | Supported | [Three.js layers](./motion.md), cameras, lighting, materials and timeline sampling |
| Math | Partial | [LaTeX steps, plots, FFT, rays and voxel traversal](./motion.md). General graph and tree layouts remain open |
| Headless batch render | Partial | The local service runs the delivery queue and accepts MCP render requests. A standalone batch CLI remains a goal. |
| Animated images and video codecs | Supported | [Delivery tests](../scripts/tests/test-delivery.mjs) cover GIF, animated WebP, MP4, MOV, MKV, and WebM. Availability depends on enabled plugins and encoders. |
| Studio / Player / Lambda | Not planned | Non-goals |
| Deterministic output | Partial | Code scenes are close; fonts/audio need work |

### Code Hike-oriented capabilities

| Capability | Status | Notes |
| --- | --- | --- |
| Filename, language, line numbers | Partial | 64-line gutter limit today |
| Code tabs | Partial | Controller binding limitation |
| Callout, underline, bracket, line | Supported | See [annotation presets](./transitions.en.md#annotations). |
| Mark / word highlight | Partial | Focus only; dedicated mark pending |
| Focus transition / auto-scroll | Partial | Static focus today |
| Multi-step code story | Not implemented | CodeStory milestone |
| Diff | Partial | Static side-by-side only |
| Token transitions | Partial | Motion Canvas Code supports it; CodeStage does not expose it |
| Scrollycoding / slideshow / spotlight | Not implemented | Planned |
| Word wrap | Not implemented | Long lines clipped |
| Code Hike comment annotations | Not planned as syntax | Optional migration helper later |
| Interactive copy/hover/link | Not planned | Video context |

## Verify a change

1. Reproduce the task in a demo or a temporary project.
2. Update the matching row and link to the example or regression test.
3. Update both README files if the change affects setup, available projects, or documented commands.

## Non-goals

- Remotion Lambda, Cloud Run, Player, Studio clone.
- Ae-level VFX, particles, fluid, SDF, GI, 3D engine.
- Professional DAW.
- Interactive web code.
- Cloud collaboration.
