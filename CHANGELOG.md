# 更新日志

**简体中文** · [English](#english)

这里记录影响剪辑、交付和插件兼容性的变化。安装步骤见 [README](./README.md#开始剪辑)。

## 1.0.0-rc.3 — 待发布

- npm 包和 GitHub 仓库共用根目录的 README。npm 页面包含完整的 SVG 封面、架构图、样片截图和使用指南，图片与文档链接指向对应版本的 GitHub 提交。

## 1.0.0-rc.2 — 2026-12-28

- 维护者可在 GitHub Actions 中通过 OIDC 将候选包暂存到 npm。上线前仍需人工审批。详见[发布说明](./docs/release-1.0.0.md)。
- 源码包根目录保留中文和英文两份 README，更新了 npm 安装说明。编辑器功能、项目格式和插件 API 与 `1.0.0-rc.1` 相同。

## 1.0.0-rc.1 — 2026-12-28

### 新增功能

- **剪辑**。在源监视器中标记入点和出点，将画面或独立音频插入、覆盖到目标轨道。使用双画面预览修剪相邻镜头，在曲线面板同时移动多个关键帧。
- **多语言制作**。在同一项目中对照编辑两种语言的时间轴，分别设置字幕、旁白、素材和封面。选择“画面优先”可固定镜头长度，保留各语言录音的实际时长。
- **脚本与分镜**。将双语文稿拆成镜头，添加参考图并固定到时间轴。用分层封面为不同语言和画幅导出图片。
- **动效与调色**。在项目内编写、预览和渲染 Motion Canvas TSX 场景。内置插件提供代码、数学和三维动效，以及片段与时间轴的节点调色。
- **审片与交付**。通过 MCP 让外部客户端检查指定版本的画面和字幕。导出前可比较不同语言的混音响度和真峰值，交付时可将分镜标题或标记写入成片章节。

### 工作区与预览

- 支持停靠面板和自定义快捷键。界面提供十种语言，默认使用简体中文。阿拉伯语界面的时间轴和预览进度条从右向左推进。
- 新项目和内置样片默认使用 720p DNxHR LB 代理。停用格式拓展时使用 H.264。保存后自动清理失效的预览缓存。
- 内置样片换为[《一粒种子的几何》](./docs/seed-geometry.md)，包含 24 个分镜、双语旁白、可编辑动效和分层封面。[素材来源与 CC0 声明](./content/seed-geometry/ASSETS.md)

### 兼容性与升级

- 主应用、编辑器、UI 和 MCP 服务使用 `1.0.0-rc.1`。宿主插件 API 和 16 个内置插件保留 `1.0.0`，项目文件格式仍为 `2`。第三方插件若要求内置插件版本至少为 1.3 或 1.4，请核对依赖并重新测试。
- 新词典默认使用 CLIFF 1.2，仍可导入 1.1。构建工具升级到 Vite 8 和 TypeScript 7。
- 旧样片可能依赖已移除的专用动效。升级前请在原环境保留项目副本和成片。详见[候选版发布说明](./docs/release-1.0.0.md)。

### 安装与文档

- 新增 npm 命令行包 `@gamegeek-saikel/scenotion`，提供 `latest`、`beta` 和 `alpha` 三种发布渠道。维护者可独立选择版本号和渠道。安装后运行 `scenotion start` 启动本地编辑器，也可继续从 Git 源码启动。
- README、贡献指南和技术文档以简体中文为主，提供英文译本和内置样片的实机截图。

## English

### 1.0.0-rc.3 — Unreleased

- The npm package now uses the full repository README, including the SVG cover, diagrams, screenshots and guides. Images and documentation links point to the release commit on GitHub.

### 1.0.0-rc.2 — 2026-12-28

- Maintainers can stage packages on npm through GitHub Actions using OIDC. Publishing still requires manual approval.
- The source archive includes only the Chinese and English READMEs at the root, with updated npm installation instructions. Editor features, the project format and the plugin API are unchanged from `1.0.0-rc.1`.

### 1.0.0-rc.1 — 2026-12-28

- **Installation and docs.** Install `@gamegeek-saikel/scenotion` and run `scenotion start`, or run from Git. Maintainers choose `latest`, `beta` or `alpha` independently of the version suffix. The README, contributing guide and technical guides now default to Simplified Chinese and link to English translations.
- **Editing.** Mark source ranges, insert or overwrite video and audio, trim adjacent shots in a dual viewer and move multiple keyframes together.
- **Localization.** Compare two timelines side by side. Keep shot lengths fixed while using separate voice takes, captions, media and covers for each language.
- **Planning and motion.** Pin storyboard references to the timeline, design layered covers, edit project-local Motion Canvas TSX scenes and grade individual clips or the full timeline.
- **Review and delivery.** Review specific revisions through MCP, compare loudness and true peaks across languages and export chapters from shot titles or markers.
- **Workspace and preview.** Dock panels, customize shortcuts and choose from ten interface languages. New projects default to 720p DNxHR LB proxies, with H.264 when the formats plugin is disabled.
- **Compatibility.** The host API is `1.0.0` and the project format remains `2`. Recheck plugin dependencies that require bundled versions 1.3 or 1.4. New dictionaries use CLIFF 1.2 and the importer still accepts 1.1. Builds use Vite 8 and TypeScript 7.
- **Sample migration.** [Seed Geometry](./README.en.md#seed-geometry) replaces the previous sample. Keep a copy and a render of older edits before upgrading, as some scenes are no longer bundled.
