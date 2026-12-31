<h1 align="center">
  <img src="./docs/assets/banner-scenotion.svg" alt="Scenotion 多语言视频编辑器" width="100%">
</h1>

<p align="center">
  <strong>简体中文</strong> · <a href="./README.en.md">English</a>
</p>

<p align="center">
  <a href="#开始剪辑">快速开始</a> ·
  <a href="#一粒种子的几何">内置样片</a> ·
  <a href="#常用工作流">使用指南</a> ·
  <a href="#软件架构">软件架构</a> ·
  <a href="./CHANGELOG.md">更新日志</a>
</p>

**Scenotion** 是基于 Motion Canvas 的本地视频编辑器。不同语言的版本共用一条剪辑时间轴。切换语言就能检查对应的旁白、字幕、动效文字和封面，也可以为特定地区替换素材和转场。

![Scenotion 视频工作区，时间轴停在《一粒种子的几何》第 4 秒，画面两侧为项目素材和检查器](./docs/assets/timeline-zh-CN.png)

Scenotion 是独立项目，与 Motion Canvas 无隶属关系。

## 开始剪辑

使用 Node.js 22（至少 22.12）、24 或 26 及以上版本、npm 10 或更高版本，以及 Chrome 或 Edge。

### 通过 npm 安装

日常使用推荐安装 `latest`。如需测试其他版本，请选择已发布的渠道。

| 渠道 | 安装命令 | 常见版本 |
| --- | --- | --- |
| 默认渠道 | `npm install -g @gamegeek-saikel/scenotion@latest` | 正式版 |
| 测试渠道 | `npm install -g @gamegeek-saikel/scenotion@beta` | Beta 测试版 |
| 实验渠道 | `npm install -g @gamegeek-saikel/scenotion@alpha` | Alpha 预览版 |

渠道由维护者在发布时指定。安装后先检查版本，再启动编辑器。Scenotion 1.0.1 正式版的版本号为 `1.0.1`，不带 `-rc` 后缀。

~~~bash
scenotion --version
scenotion start
~~~

首次启动需要联网。启动器将随包源码解压到用户主目录的 `.scenotion/runtime/`，按锁文件安装依赖并构建界面。以后运行 `scenotion start` 会复用相同版本的运行环境。

每次运行 `scenotion start`，服务就绪后都会自动在默认浏览器中打开编辑器。按 **Ctrl+C** 停止服务。

### 从 Git 源码启动

~~~bash
git clone git@github.com:GameGeek-Saikel/scenotion.git
cd scenotion
npm ci
npm run serve
~~~

### 打开项目

1. 如果编辑器没有自动打开，请在浏览器中打开 Vite 输出的地址。想跟着[样片练习](#一粒种子的几何)，请打开 **Seed Geometry**。要剪辑自己的素材，请选择 **新建项目** 或 **导入文件夹**，然后继续以下步骤。
2. 在 **项目素材** 中点击 **导入视频**。点击素材旁的监视器图标，按 **I** 和 **O** 标记范围，再选择 **插入** 或 **覆盖**。
3. 在时间轴上选择片段。按 **T** 修剪相邻镜头，按 **A** 返回选择工具。按 **Shift+K** 编辑关键帧曲线。
4. 点击 **导出**，选择语言、渲染范围和格式，再将任务加入交付队列。

编辑器默认使用简体中文。启用 **界面语言** 后，可在项目库顶栏的语言菜单中选择十种内置语言。阿拉伯语界面的时间轴和播放进度条从右向左推进。预览区的视频语言单独设置。要用英文界面预览中文视频，请在支持中文的项目地址后添加 `?ui=en-US&locale=zh-CN`。

## 一粒种子的几何

在项目库打开 **Seed Geometry**，即可编辑样片副本。短片从向日葵微距实拍开始，用三维场景、公式推导和代码动效解释花盘上的螺旋。全片 3 分 36 秒，24 个镜头均附分镜图。[素材来源与 CC0 声明](./content/seed-geometry/ASSETS.md) · [按时间码练习](./docs/seed-geometry.md)

### 同一段画面，两种旁白

暂停在 **00:04**，切换预览区的视频语言，观察片名和字幕的变化，再从头试听两种旁白。第一个镜头固定为 9 秒。两段录音都从第 0.30 秒开始，英文旁白比中文早约 1 秒结束。

![第一镜的两段旁白波形，英文长 4.92 秒，中文长 6.03 秒，播放头位于第 4 秒](./docs/assets/seed-geometry.svg)

### 给镜头调色

将播放头移到 **00:21**，打开 **调色**，选择 V1 上从 **00:18** 开始的片段。旁路 **Honey** 节点，对比花瓣的黄色和蜜蜂周围的暗部。两个语言版本共用这组调色参数。

![调色工作区中的蜜蜂特写、三个串行节点、色轮、曲线和波形图](./docs/assets/color-zh-CN.png)

| [脚本与分镜](./docs/storyboard.md) | [封面制作](./docs/cover.md) |
| --- | --- |
| [![双语文稿、首镜参考图和分镜列表](./docs/assets/script-zh-CN.png)](./docs/assets/script-zh-CN.png) | [![中文封面中的标题、说明和花盘图层](./docs/assets/cover-zh-CN.png)](./docs/assets/cover-zh-CN.png) |
| 选中一个镜头，对照分镜参考图和实拍原片。 | 切换语言，对比同一构图中两个版本的标题与说明。 |

如需保留之前的剪辑，在项目卡片的「…」菜单选择 **从内置示例新建副本**，即可打开最新版样片。

## 常用工作流

| 任务 | 指南 |
| --- | --- |
| 连接外部 AI 制作视频 | [MCP、上下文与授权](./docs/ai.md) |
| 编写、编译和调试项目内的 Motion Canvas TSX | [通过 MCP 创作原生动效](./docs/ai.md#原生-motion-canvas-代码) |
| 创建、迁移或备份项目 | [项目管理与迁移](./docs/projects.md) |
| 写大纲、规划镜头或给时间轴添加参考 | [脚本与分镜](./docs/storyboard.md) |
| 设计分层封面，按语言和比例导出 | [封面制作](./docs/cover.md) |
| 剪辑视频、动效和原声 | [时间轴操作](./docs/narration.md#时间轴工具栏)、[快捷键](./docs/narration.md#时间轴快捷键) |
| 制作和复用 3D、公式推导和算法动效 | [项目动效与 TypeScript API](./docs/motion.md) |
| 给片段或整条时间轴调色 | [色彩管理、节点与示波器](./docs/grading.md) |
| 统一调整单轨或合成画面 | [视频轨道和视频总线](./docs/narration.md#调整视频轨道和视频总线) |
| 添加字幕、录制旁白和混音 | [剪辑与旁白指南](./docs/narration.md) |
| 创建项目词典或关联地区素材 | [CLIFF 本地化指南](./docs/localization.md) |
| 选择编解码器、导出字幕或分片交付 | [交付设置](./docs/narration.md#导出) |
| 自定义界面或接管工作区 | [插件教程](./docs/plugin-tutorial.md)、[插件管理与恢复](./docs/plugins.md) |

## 软件架构

浏览器负责剪辑交互和 Motion Canvas 场景预览。本地 Node.js 服务读写项目文件，调用 FFmpeg 处理媒体，并管理渲染队列。插件可以扩展编辑器、服务端或同时扩展两者。

![浏览器编辑器通过本地服务读写项目目录，插件可扩展编辑器和服务端](./docs/assets/architecture.zh-CN.svg)

### 代码结构

| 目录 | 职责 |
| --- | --- |
| [src/narration](./src/narration) | 时间轴模型、媒体编辑、旁白和交付参数 |
| [src/plugins](./src/plugins) | 插件清单、依赖解析和 SDK |
| [plugins](./plugins) | 剪辑、本地化、硬件加速和格式支持等内置插件 |
| [editor](./editor) | 工作区、编辑命令、插件加载和本地化 |
| [server](./server) | 本地项目存储、媒体处理、插件校验和渲染 |
| [packages/scenotion-ui](./packages/scenotion-ui) | Motion Canvas UI 分支 |
| [plugins/code/src/core](./plugins/code/src/core)、[src/scenes](./src/scenes) | 代码动效和场景 |
| [tests](./tests)、[scripts](./scripts) | 单元测试、浏览器回归和开发工具 |

## 开发和验证

用 `npm test -- --list` 查看可选模块。用空格分隔多个模块，例如 `npm test -- localization plugins`。同一轮只构建一次 UI，重复的模块只运行一次。

| 命令 | 用途 |
| --- | --- |
| `npm run serve` | 启动本地编辑器和项目服务 |
| `npm run check` | 检查场景和共享模块的类型 |
| `npm test` | 运行单元测试，检查模块依赖、文档链接和命令 |
| `npm test -- tests/transitions.test.ts` | 只运行指定的单元测试文件 |
| `npm test -- watch` | 文件变更时重新运行相关单元测试 |
| `npm test -- types` | 检查编辑器、服务端、插件示例和测试的类型 |
| `npm test -- localization` | 在临时项目中验证语言切换、CLIFF 导入和插件恢复 |
| `npm test -- source-proxy proxy-playback` | 验证素材代理生成、缓存复用和暂停后的精确定位 |
| `npm test -- fast-export render-recovery delivery` | 验证快速导出、渲染中断恢复和交付队列 |
| `npm test -- release` | 依次运行所有集成测试，包含耗时的视频导出 |
| `npm run check:licenses` | 对照锁文件检查第三方许可清单 |
| `npm run build` | 构建 UI 分支，检查类型并生成生产包 |

修改媒体处理代码时，按[剪辑回归测试表](./docs/narration.md#按改动选择测试)选择模块。比较性能时，分别参考[预览代理测速](./docs/preview-benchmark.md#复现素材代理测试)和[视频导出基准](./docs/export-benchmark.md#复现)。

## 项目入口

样片入口为 `src/projects/seed-geometry.ts`。空白项目使用 `src/projects/footage.ts`。

样片在项目内保存了四个 TSX 场景。通过 MCP 调用 `native_motion` 的 `debug` 操作，检查 00:27 开始的花盘 `relief` 或 03:00 开始的球面 `orbit`。传入场景内的时间，例如 `[1, 5]`。离线渲染器会返回实际后端，以及浏览器可提供的 WebGPU 适配器信息。运行 `node scripts/benchmark-native.mjs` 可[比较画面传输耗时](./docs/preview-benchmark.md#原生动效单帧测速)。

## 代码 API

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

- `CodeStage` 每次处理一个 `nextCode` 目标。
- 使用 `createCodeAnnotations(code)` 创建的注释会随行级切换重新定位。独立注释保留原位置。
- 代码视口支持纵向滚动，超出宽度的行会被裁切。支持的语言见[语法高亮配置](./plugins/code/src/core/highlight.ts)。

## 生成审查片

要从已有的 MP4 生成 720p 无声审查片，请先确保终端可以运行 `ffmpeg`，再把命令中的路径换成实际成片路径。

~~~bash
npm run review -- "output/Seed Geometry.mp4" seed-geometry
~~~

输出文件为 `reviews/seed-geometry-720p.mp4`。需要音频时请使用原始成片。

## 维护文档

- [Scenotion 1.0.0 正式版发布说明与插件兼容性](./docs/release-1.0.0.md)
- [剪辑待办与验收条件](./TODO.md)
- [剪辑操作对照](./docs/resolve-comparison.md)
- [插件宿主维护指南](./docs/plugin-maintenance.md)
- [贡献指南](./CONTRIBUTING.md)、[UI 分支](./docs/ui-fork.md)
- [视频和音频转场](./docs/effects.md)、[示例特效包](./examples/plugins/iris)
- [场景本地化](./docs/i18n.md)、[代码切换预设](./docs/transitions.md)
- [技术视频需求基线](./docs/requirements.md)、[工作流支持情况](./docs/parity.md)
- [素材与字体](./docs/assets.md)、[第三方声明](./THIRD_PARTY_NOTICES.md)

## 许可证

Scenotion 自有代码及文档采用 [MIT](./LICENSE)。
运行 `npm run check:licenses`，对照锁文件检查第三方依赖清单。
Motion Canvas UI 上游代码保留原有的 [MIT 许可](./packages/scenotion-ui/LICENSE)。
其他组件的许可见[第三方声明](./THIRD_PARTY_NOTICES.md)。

Copyright (c) 2026 Saikel-Orado-Liu aka GameGeek-Saikel.
