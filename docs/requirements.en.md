# Technical video requirements

[简体中文](./requirements.md) · **English**

This design baseline records requirements for technical videos. The priorities and milestones describe goals. See [workflow support](./parity.en.md) for implemented features, [editing tasks](../TODO.md) for current priorities, and [asset guidelines](./assets.en.md) for repository policy.

## 1. Product

Scenotion is a local-first technical video workbench built on Motion Canvas.
It covers code explainers and technical videos with code-first scenes, in-project voiceover
recording and alignment, localized variants, and batch export.

The project targets technical educators, independent creators, and small content teams. The primary testing environment is Windows with a Chromium browser.

## 2. Workflow coverage

The [workflow matrix](./parity.en.md) covers scene authoring, preview, recording, captioning, localization, and delivery. It also lists the reference versions, limits, and supporting examples.

## 3. User journeys

| Journey | User | Must be able to |
| --- | --- | --- |
| J1 | Remotion user | Define video/scenes/sequences, pass props, use assets, render MP4 |
| J2 | Code Hike user | Write a multi-step code story, focus, annotate, diff, scroll |
| J3 | Narrator | Record, review, trim, align, retake voiceover inside the project |
| J4 | Localizer | Switch text/voice/captions, batch-render en-US and zh-CN |
| J5 | Science explainer | Use equations, paper layout, diagrams, algorithm traces |

## 4. Design decisions

| Area | Decision |
| --- | --- |
| 3D | Integrate Three.js through a Motion Canvas node and reusable project scenes. |
| Timeline | Fixed for footage. Explanations can follow the human take duration per locale. |
| Voiceover | Human narration only. R toggles microphone recording. Save chunks locally. |
| Audio persistence | Store recordings in the project’s `Media/` directory. Built-in development projects use `voiceover/`. |
| Output | Use project render settings and produce separate files per language. Offer caption and audio output options. |
| UI localization | The UI fork exposes the workspace entry point. The editor owns timeline controls, plugin integration, and CLIFF messages. |
| Fonts | Projects supply their own fonts. |
| Locales | Provide Chinese and English by default. Accept project languages through BCP 47 tags and CLIFF resources. |
| Test project | Extend the existing seed-geometry project at 720p. |
| Assets | Keep private footage, recordings, fonts, and output files outside version control. Document distributed assets. |

## 5. Requirements

The priority column uses **M** for required work, **S** for follow-up work, **C** for later work, and **N** for excluded work.

### 5.1 Video and rendering

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| V-01 | M | Video manifest: id, scenes, locales, render profile | One project can declare multiple locales and outputs |
| V-02 | M | Scene order, beats, fade/slide/wait transitions | Three scenes render in order |
| V-03 | M | Project variables / props | Same code renders different variants |
| V-04 | M | Headless batch CLI: project, locale, fps, scale, range | One command renders the test reel |
| V-05 | M | Render profile: per-locale files, captions mode, audio mode | User can choose output shape |
| V-06 | M | Deterministic time, random seed, fonts | Same frame renders identically twice |
| V-07 | S | Still frames and thumbnails | Cover frame export |
| V-08 | S | Progress, retry, resume | Long render can resume |
| V-09 | N | Lambda/Cloud Run/remote rendering | Not implemented |

### 5.2 Code and Code Hike parity

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| C-01 | M | CodeStage: filename, language, line numbers, focus, auto-fit, viewport | No 64-line gutter limit |
| C-02 | M | CodeStory: multiple steps, next/goTo/play, per-step code/focus/line states/annotations/scroll/hold | Five-step walkthrough can go forward/backward |
| C-03 | M | Annotations: callout, underline, bracket, line, mark/word highlight, ref/footnote | Annotations follow code edits |
| C-04 | M | Focus animation and auto-scroll | Focus change lands on the intended range |
| C-05 | M | Long-line policy: clip, horizontal scroll, shrink, wrap | 100+ column code remains readable |
| C-06 | M | Languages and themes: TS, JS, JSON, Python, C/C++, Rust, Go, Java, SQL, YAML, Markdown, HTML, CSS; dark/light | Common languages highlight |
| C-07 | S | Diff: side-by-side or unified, line and word diff, animated | Animated before/after |
| C-08 | S | Terminal and pseudocode blocks | Terminal and algorithm pseudocode |
| C-09 | S | Layouts: code + prose (scrollycoding), slideshow, spotlight | Narrative code layout |
| C-10 | S | Load code from files; optional Code Hike-style comment annotations | Code can come from a file |
| C-11 | M | Performance: 500 lines, 20 steps, 4K, no node explosion | Reference scene renders reliably |

### 5.3 Voiceover and audio

Support recording and editing voiceover alongside the video preview.

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| A-01 | M | Microphone recording: device picker, permission, input meter, 48 kHz mono, countdown/preroll | Select mic and record after 3-2-1 |
| A-02 | M | Record against video preview, optional muted guide track, headphone hint | Voice and picture stay aligned |
| A-03 | M | Save immediately to local project, crash recovery, autosave | Closing the tab does not lose a take |
| A-04 | M | Takes per line: play, select active, delete, import external audio | A/B compare two takes |
| A-05 | M | Waveform editor: zoom, playhead, trim, offset, gain, fade in/out, normalize | Non-destructive and undoable |
| A-06 | M | Alignment: snap to line/scene/beat/playhead, plus/minus 10 ms nudge, latency calibration | 30 s take synchronized within 50 ms |
| A-07 | M | Script model: stable line ids, per-locale text, beat anchor, duration budget | Same line id across locales |
| A-08 | M | Per-locale voice tracks; switch preview; duration comparison | English and Chinese do not mix |
| A-09 | M | Basic mix: voice + music + SFX, ducking, fades, loudness normalization | Preview and export sound balanced |
| A-10 | M | Privacy: recordings stay local, ignored by Git, never uploaded | No recording in git status |
| A-11 | S | Continuous recording, punch-in, multi-take comping | Later enhancement |
| A-12 | C | Time-stretch, noise reduction, EQ, compression, spectral editing | Later; no DAW scope |
| A-13 | M | Chromium-based browser support and clear unsupported-browser message | Firefox/Safari documented |

### 5.4 Captions

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| S-01 | M | Caption cues: start, end, text, speaker, optional word timings | Per-locale cues |
| S-02 | M | Generate cues from narration lines; edit text and timing | Recording a line creates a cue |
| S-03 | M | Import/export SRT and VTT; ASS optional | Exported SRT loads in a player |
| S-04 | M | Burn-in, sidecar, or both | Render profile chooses |
| S-05 | M | Safe area, max two lines, Latin/CJK line length, readability checks | No overflow at 4K |
| S-06 | S | Word highlight/karaoke, speaker labels | Optional |
| S-07 | M | Offline speech recognition | Transcribe footage using the local Windows language pack and preserve scripted readings |

### 5.5 Localization and output

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| L-01 | M | Separate editorLocale and videoLocale | Chinese UI can preview English video |
| L-02 | M | Typed catalog, interpolation, plural, number/date/unit formatting | Missing keys fall back with a warning |
| L-03 | M | VideoManifest declares locales, default, fonts, audio, captions, assets, timing | One video declares multiple languages |
| L-04 | M | All on-canvas text is localizable | No hardcoded UI text except code content |
| L-05 | M | Auto text layout: wrap, fit, CJK breaks, safe area | English and Chinese do not overflow |
| L-06 | M | Per-locale voice, captions and fonts; switch preview | Switch without restarting the project |
| L-07 | M | Batch render: locale all; output per-locale video and subtitles | One command produces both versions |
| L-08 | M | Output choices: per-locale files, sidecar, burn-in, optional multi-track master | User configures the project |
| L-09 | S | Pseudo-locale and translation coverage checks | CI catches missing or overflowing text |
| L-10 | C | RTL languages | Later |

### 5.6 Editor UI

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| U-01 | M | Targeted UI fork for editor and timeline; wrapper remains for i18n and plugins | Fork base and patches documented; upgrade is deliberate |
| U-02 | M | Full UI localization: navigation, settings, playback, timeline, console, project selection, meta labels, exporter labels, tooltips | Chinese coverage at least 95 percent |
| U-03 | M | Persist language choice; correct html lang; refresh keeps it | Reload keeps Chinese UI |
| U-04 | M | Scenotion panel: UI language, video language, narration entry, render all, status | Panel usable |
| U-05 | M | Narration timeline: voice lane, waveform clips, playhead sync, record, takes, properties | Reference narration flow works in the timeline |
| U-06 | S | Render queue, progress and errors | No terminal needed |
| U-07 | S | Scenotion branding and dark theme; retain Motion Canvas attribution | Workflow unchanged |
| U-08 | M | Forked UI keeps MIT notices, fork base and modification markers | License and patches auditable |
| U-09 | M | Timeline has separate voice and caption lanes; clips can be selected and seek the player | A recorded take appears as a timeline clip |

### 5.7 Assets and fonts

Fonts are project assets. Scenotion does not ship, select, bundle, cache or license fonts.

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| AS-01 | M | Keep private media and generated exports out of Git | Changes contain only source, documentation, and reviewed resources |
| AS-02 | M | Local/private asset directories are ignored | git status stays clean after use |
| AS-03 | M | Fonts may come from cloud CSS, npm packages, or local files; local files are ignored | Project can use a cloud font without repo changes |
| AS-04 | M | Scenotion only waits for project-specified fonts before preview/render; it fails visibly if a required font is missing | No silent fallback in production render |
| AS-05 | M | Voice recordings and personal media are never committed | No voice files in Git |
| AS-06 | S | If an asset is distributed, record source and license in assets.md; not a prerequisite for local use | License traceable when needed |
| AS-07 | M | Ignore generated review videos | Creating a review copy leaves the working tree unchanged |

### 5.8 Science visuals

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| P-01 | M | Equations: block equations, numbering, step highlight, reuse Motion Canvas Latex | Animated equation at 4K |
| P-02 | S | Paper layout: title, authors, abstract, figure, citation, theorem, footnote, two columns | Paper-style shot |
| P-03 | S | Data-driven diagrams: nodes, edges, groups, layout, icons, animated draw | No hand-written coordinates |
| P-04 | S | Algorithm traces: arrays, matrices, graphs, trees, DP tables, pointers, synchronized with code lines | Sorting or DP example |
| P-05 | M | Auto text layout for titles, labels and captions | No overflow in the test reel |

### 5.9 3D

| ID | P | Requirement | Acceptance |
| --- | --- | --- | --- |
| 3D-01 | M | Render Three.js geometry, lights and cameras at source time inside Motion Canvas | Seek in both directions, reuse a project scene and export localized frames |
| 3D-02 | N | Custom 3D engine, modeling suite, particles, fluid, SDF, GI, complex post-processing | Out of scope |

Three.js renders the scene. Scenotion owns the [node adapter](../plugins/three/src/core/ThreeStage.ts), deterministic time, preview and export.

## 6. Data models

Use the source types when adding fields or writing project integrations. The requirements above describe product goals, including capabilities beyond these types.

| Data | Source of truth |
| --- | --- |
| Script lines, languages, voice takes, and bindings | [Narration model](../src/narration/model.ts) |
| Video clips, audio sources, and keyframes | [Clip model](../src/narration/video.ts) |
| Reusable 3D and math scenes | [Motion schema](../src/motion/schema.ts) |
| Project settings and regional overrides | [Project settings](../src/narration/projectSettings.ts) |
| Timeline clocks and caption cues | [Timeline](../src/narration/timeline.ts) |
| Persisted script validation | [Script format](../server/scriptFormat.ts) |
| Project folders, media, and snapshots | [Project storage](./projects.md) |

## 7. Test project

Extend the [Seed Geometry project](../src/projects/seed-geometry.ts) to cover these target scenarios.

| Scene | Purpose | Priority |
| --- | --- | --- |
| Existing six code scenes | Regression baseline | M |
| CodeStory five steps | Multi-step code, focus, annotations | M |
| Localization/captions | Same scene in en-US and zh-CN | M |
| Narration | Synthetic audio and caption pipeline test | M |
| Math/paper | Equation and paper-style layout | S |
| Diagram/trace | Data-driven architecture or algorithm trace | S |
| 3D | Test rendering in temporary projects with `npm test -- motion` | M |

- Use the review script to produce a 720p copy outside version control.
- For 4K spot checks, render a still or a short frame range.
- Narration tests use a Playwright fake microphone and an isolated data directory.

## 8. Non-functional requirements

| Area | Requirement |
| --- | --- |
| Determinism | Same project and frame render identically; fixed time, random and font inputs |
| Performance | 500-line code and 20 steps remain usable; no 2N node explosion |
| Data safety | Autosave recordings; crash recovery; confirm destructive edits |
| Privacy | Microphone only after user gesture; no upload; no telemetry |
| Security | Local server on 127.0.0.1; path validation; subtitle HTML sanitized; assets untrusted |
| Licensing | Tracked assets are redistributable; MIT notices retained |
| Accessibility | Keyboard recording/preview; ARIA; contrast |
| Compatibility | Chrome/Edge current; Windows first; macOS/Linux secondary |
| Offline | Rendering does not require network when dependencies and assets are local |
| Repository | Exclude private assets and generated reviews. Document distributed resources. |
| Versioning | Manifest version and migration notes for breaking changes |

## 9. Milestones

| Phase | Scope | Exit criteria |
| --- | --- | --- |
| M0 | Requirements, parity and asset docs; .gitignore; test/CI skeleton; P0 bug fixes | check/test pass; no new media tracked; docs reviewed |
| M1 | i18n catalog, AutoText, font loading; editor wrapper; Chinese UI; remove hardcoded scene text | UI Chinese at least 95 percent; en/zh no overflow |
| M2 | Narration timeline: voice lane, record, takes, waveform, trim/offset/gain/fade, snap, local save, caption link | A 30 s line can be recorded, seen as a timeline clip, edited, aligned and retaken |
| M3 | Mix, caption export/burn-in, per-locale render, output profile, extended 720p review | One command produces en/zh versions |
| M4 | CodeStory, focus animation, mark, diff, languages/themes, layouts | Five-step code walkthrough |
| M5 | Math/paper, diagrams, algorithm traces | Science test reel |
| Later | Continuous recording, advanced audio, multi-track master, RTL | Deferred |

## 10. Definition of done

- The extended seed-geometry reel renders at 720p in one command.
- en-US and zh-CN versions show correct text, captions and (test) audio without manual editing.
- A 30 s voiceover line can be recorded, trimmed, aligned and retaken in the editor.
- UI switches between English and Chinese without losing work.
- 4K still or frame-range export passes.
- Keep recordings, private fonts, and generated reviews outside version control.
- Unit, visual and render checks pass.

## 11. Deferred

- General-purpose 3D modeling and Blender project editing.
- Continuous/punch-in recording; advanced audio editing.
- Additional multitrack mastering controls and right-to-left layout.
- SDF/fluid/particles and Ae-level VFX.
- Remotion ecosystem features.
