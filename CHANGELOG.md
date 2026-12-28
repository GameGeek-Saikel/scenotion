# 更新日志

**简体中文** · [English](#english)

这里记录 Scenotion 各版本的功能变化、兼容性说明和发布流程调整。安装方法见[快速开始](./README.md#开始剪辑)。

## 1.0.0-rc.3 — 2026-12-28

- [npm 包页面](https://www.npmjs.com/package/@gamegeek-saikel/scenotion/v/1.0.0-rc.3)和 GitHub 共用根目录的 README。在 npm 上也能查看 SVG 封面、架构图、样片截图和完整使用指南。
- 打包时将图片、文档、源码目录和章节链接指向发布版本对应的 GitHub 提交。即使后续调整仓库目录，旧版说明仍能打开对应的文件。
- 新增回归测试，检查链接转换后 README 的正文和图片是否完整。

## 1.0.0-rc.2 — 2026-12-28

### 变更

- 更新 npm 安装说明。源码包根目录只保留中文 `README.md` 和英文 `README.en.md`。
- 首次通过 GitHub Actions 使用 OIDC 将候选包暂存到 npm。维护者核对版本、渠道和摘要后，通过双重验证批准上线。
- 修复 Linux 暂存工作流跳过安装脚本后无法运行 `ffprobe` 的问题。媒体测试前会恢复执行权限并检查版本。

编辑器功能、项目格式和插件 API 与 `1.0.0-rc.1` 相同。

---

## 1.0.0-rc.1 — 2026-12-28

首个公开候选版。

### 新增功能

- 在源监视器中标记入点和出点，将视频或独立音频插入或覆盖到目标轨道。用双画面预览修剪相邻镜头，在曲线面板中成组移动关键帧。
- 在同一项目中对照两个语言版本，分别编辑旁白、字幕、素材和封面。选择“画面优先”可固定镜头长度，同时保留各语言录音的实际时长。
- 将双语文稿拆成镜头，把分镜参考图固定到时间轴，并按语言和画幅制作分层封面。
- 在项目中编写、预览和渲染 Motion Canvas TSX 动效。内置插件支持代码、数学和三维场景，以及片段和时间轴的节点调色。
- 通过 MCP 审查指定版本的画面和字幕。导出前可比较不同语言的混音响度和真峰值，交付时可将分镜标题或标记写入成片章节。
- 支持停靠面板、自定义快捷键和十种界面语言。默认使用简体中文。阿拉伯语界面的时间轴和预览进度条从右向左推进。
- 内置 CC0 样片[《一粒种子的几何》](./docs/seed-geometry.md)，包含 24 个分镜、双语旁白、可编辑动效和分层封面。[素材来源与许可](./content/seed-geometry/ASSETS.md)

### 其他变更

- 新增 `@gamegeek-saikel/scenotion` 命令行包。安装后运行 `scenotion start` 启动本地编辑器，也可从 Git 源码启动。
- 新项目和内置样片默认使用 720p DNxHR LB 代理。停用格式拓展时使用 H.264。保存项目后自动清理失效的预览缓存。
- 新词典默认使用 CLIFF 1.2，仍可导入 1.1。构建工具升级到 Vite 8 和 TypeScript 7。

### 兼容性与升级

- 宿主插件 API 和 16 个内置插件的版本保持为 `1.0.0`，项目文件格式保持为 `2`。若第三方插件将内置插件的最低版本设为 1.3 或 1.4，请核对依赖并重新测试。
- 旧样片可能依赖已移除的专用动效。升级前请在原环境保留项目副本和成片。详见[候选版发布说明](./docs/release-1.0.0.md)。

## English

See [Getting started](./README.en.md#start-editing) for installation instructions.

### 1.0.0-rc.3 — 2026-12-28

- The [npm package page](https://www.npmjs.com/package/@gamegeek-saikel/scenotion/v/1.0.0-rc.3) now shows the full repository README, including the SVG cover, architecture diagram, screenshots and guides.
- Packaging pins images, documents, source directories and section links to the release commit on GitHub so they keep working when the repository changes.
- Added regression tests to check that rewriting links preserves the README text and images.

### 1.0.0-rc.2 — 2026-12-28

#### Changed

- Updated the npm installation instructions. The source archive now contains just two root READMEs, `README.md` in Chinese and `README.en.md` in English.
- Staged a release candidate on npm through GitHub Actions and OIDC for the first time. Maintainers review the version, distribution tag and checksum before approving publication with two-factor authentication.
- Fixed a Linux staging failure when installation scripts are skipped. The workflow restores execute permission on `ffprobe` and checks its version before running media tests.

Editor features, the project format and the plugin API are unchanged from `1.0.0-rc.1`.

---

### 1.0.0-rc.1 — 2026-12-28

First public release candidate.

#### New features

- Mark source ranges, insert or overwrite video and audio, trim adjacent shots in a dual viewer and move multiple keyframes together.
- Compare two language versions side by side. Keep shot lengths fixed while using separate voice takes, captions, media and covers for each language.
- Split bilingual scripts into shots, pin storyboard references to the timeline and design layered covers for different languages and aspect ratios.
- Write, preview and render Motion Canvas TSX scenes. Built-in plugins support code, math, 3D scenes and node-based grading for clips and timelines.
- Review specific revisions through MCP, compare loudness and true peaks across languages and export chapters from shot titles or markers.
- Dock panels, customize shortcuts and choose from ten interface languages. The interface defaults to Simplified Chinese. Arabic uses right-to-left timelines and playback progress bars.
- Explore the CC0 sample [Seed Geometry](./README.en.md#seed-geometry), with 24 shots, bilingual narration, editable motion graphics and layered covers. See [asset credits and licenses](./content/seed-geometry/ASSETS.md).

#### Other changes

- Install `@gamegeek-saikel/scenotion` and run `scenotion start` to open the local editor. Running from a Git checkout remains supported.
- New projects and the sample default to 720p DNxHR LB proxies, with H.264 when the formats plugin is disabled. Saving clears stale preview caches.
- New dictionaries use CLIFF 1.2 and the importer still accepts 1.1. Builds use Vite 8 and TypeScript 7.

#### Compatibility and upgrades

- The host plugin API and all 16 bundled plugins remain at `1.0.0`. The project format remains at `2`. Review and retest third-party plugins that specify 1.3 or 1.4 as the minimum version of a bundled plugin.
- Older samples may rely on removed scenes. Keep a project copy and a finished render from the original environment before upgrading.
