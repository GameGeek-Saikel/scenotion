# 一粒种子的几何 · Seed Geometry

从项目库打开 **Seed Geometry**。首次打开时会创建可编辑副本。如果已经打开过旧版，在项目卡片的「…」菜单选择 **从内置示例新建副本**。编辑器保留旧副本及其改动，在新目录中打开当前模板。

在脚本页选择任一分镜，可查看对应的无字幕参考图。图片取自中文时间线，切换旁白语言不会改变分镜图。进入视频页后，V1 是主画面，V2 放片名、显微标注和半径曲线，V3 放花粉粒子。A1 铺风声，A2 放转场气流，A3 放种壳触纸的拟音。VO 随语言切换旁白。

示例用 1920 × 1080 的画布预览，时间线和输出保留 3840 × 2160。需要检查细节时，在 **项目设置 → 视频监看 → 预览质量** 选择 100%。预览窗口左上角的缩放比例只控制显示大小。播放时，旁边的帧率低于 30 fps 会变红。

新建的示例副本默认使用 720p DNxHR LB 代理，空闲时会为当前语言预渲染整条时间轴。时间尺下的绿线表示该范围已缓存。要优先处理某个镜头，先将播放头放到该镜头，再点击时间轴工具栏的缓存按钮。打开 **项目设置 → 优化媒体与渲染缓存** 可以切换代理分辨率、格式和预渲染方式。

## 按时间码练习

通过 MCP 调用 `native_motion` 的 `read` 操作可以读取四个原生场景。片头片尾共用 `front`，螺线演示使用 `trace`，花盘和球面分别使用 `relief` 和 `orbit`。用 `debug` 试改并预览后，再决定是否保存。详见[原生动效流程](./ai.md#原生-motion-canvas-代码)。

| 时间 | 练习 |
| --- | --- |
| 00:04 | 依次隐藏 V3 和 V2，观察花粉、片名和实拍底片。恢复轨道，在调色页选 **V1 的 Sunflower.webm**。依次旁路 Negative、Honey、Falloff，比较高光、花瓣色相和画面边缘。 |
| 00:18–00:36 | 检查 V2 焦点圈的位置与透明度关键帧。用 MCP 预览 `relief` 的第 1、5、8 秒，观察花盘倾角和轮廓光的变化。 |
| 00:36–01:30 | 把擦除转场从 0.6 秒改为 0.3 秒后撤销。00:54 起对比半圈、三分之一圈、五分之二圈。单独试听 A3，检查敲击声是否对准新点。 |
| 01:30–02:15 | 观察长短弧、黄金角和圆面积推导。在 01:48 和 02:06 对照左下方的直线与平方根曲线，观察右侧点阵的密度变化。 |
| 02:15–02:51 | 跟随代码高亮看角度、半径、坐标换算和绘点。02:33 与 02:42 的两个片段共用动效，步长分别为 13 和 21。跨切点播放，再回拖对比弯曲方向。 |
| 02:51–03:36 | 查看数列与球面相机动画。03:09 进入实拍微距，比较模型和花盘。切换中英文，检查片尾提问、片名与风声淡出。 |

项目有 24 个九秒镜头。花盘动效的 `shotNumber` 指定要播放的镜头，片段可独立重排和修剪。第 5 个镜头用擦除从花盘切换到点阵，第 11 个镜头用推移进入圆周分割，公式、数列和球面之间使用叠化。时间线使用 30 fps，交付使用 3840 × 2160、60 fps。两种语言均选择 **画面优先**，录音从每个镜头的第 0.3 秒开始。替换录音后请检查下一句的开始时间。画面优先保留镜头时长，允许声音跨越剪辑点。

在 **封面** 页选择中文主版或英文关联版。标题、说明、栏目名和螺线图形可分别修改。导出时选择 4K 短边、PNG。视频建议使用 H.264、MP4、48 kHz 双声道 AAC、320 kb/s，同时保留 SRT。

## 审片

在 MCP 中调用 `project_context`，传入项目 ID 并指定 `section: "preflight"`。检查两种语言的画面时长、分镜偏差、字幕重叠、短字幕和离线素材。在 `review_media` 中使用 `source.kind: "timeline"` 检查转场两侧与中点。工具参数见 [MCP 指南](ai.md)。

- 运行 `npm test -- seed`，在临时项目库中新建副本，检查 Phyllotaxis 片段的画面变化、跨切点播放、回拖、调色旁路和 24 张分镜图。
- 运行 `npm test -- native-motion`，通过 MCP 检查原生场景的编译、调试、隔离、修改、回拖和合成。设置环境变量 `SCENOTION_EXPECT_WEBGPU=1` 后，测试会要求使用 WebGPU。运行 `node scripts/benchmark-native.mjs` 可[测量单帧耗时](./preview-benchmark.md#原生动效单帧测速)。
- 运行 `node scripts/sample/proof.mjs`，通过 MCP 检查中英文各 24 帧、7 个转场各 3 帧、三条音轨的信号和两种语言的整片混音。对照图保存在 `.cache/seed-proof-*` 下。

以上检查均不导出成片。测试结束后，可按[存档和测试文件说明](./projects.md#区分存档和测试文件)整理临时目录。

## 高分辨率交付

在项目根目录运行 `node scripts/sample/render.mjs zh-CN Seed-Geometry-ZH 1 60`，通过本地 MCP 输出带有 24 个本地化章节的 4K 视频、封面和字幕。英文版改用 `en-US` 和另一个文件名。输出在 `.cache/seed-master/output` 中。脚本只会在临时项目库中配置 MCP。

运行 `node scripts/sample/archive.mjs zh-CN --check`，先用前两个镜头验证分段封装。改用 `node scripts/sample/archive.mjs zh-CN --4k` 输出 3840 × 2160、60 fps。运行 `node scripts/sample/archive.mjs zh-CN` 输出 7680 × 4320、120 fps。英文版把 `zh-CN` 替换成 `en-US`。两种规格均采用 H.264 CRF 17。每个九秒镜头从时间线独立渲染，使用完整的旁白和环境声混音。FFmpeg 只复用已编码的音视频流并写入 24 个章节。该规格对内存和解码器的要求较高。

进度保存在 `.cache/seed-archive-*` 下。中断后重新运行同一命令。脚本对照项目修订、素材、实现文件和参数，验证已完成的镜头并继续导出。保存成片前检查分辨率、色彩标记、帧数、时长和章节时间。这是样片制作流程，交付队列的普通任务只支持在编码器仍运行时自动恢复。

## 复核交付文件

在安装了 `ffmpeg-static` 的工程中运行 `node scripts/sample/verify.mjs .cache/seed-master/output/Seed-Geometry-ZH.mp4 zh-CN`。英文版传入对应路径和 `en-US`。8K 版传入分段封装完成后打印的 MP4 路径。验证两镜头测试片时加 `--check`。

命令会解码成片与封面，核对画面、帧数、时长、声道、色彩标记、字幕文本、时间与章节，测量整片响度和真峰值。完整版的验收范围为 −16 ± 1 LUFS、真峰值不超过 −1 dBTP。仅允许最后一秒内结束的片尾淡黑。超过四秒的近静止画面单独列出，供人工查看。报告与文件 SHA-256 位于 `.cache/verified`。

## 素材与模型

- [原始文稿](../content/seed-geometry/story.json)、[花盘动画](../src/scenes/Phyllotaxis.tsx)、[代码动画](../plugins/code/src/scenes/CodeSeedAlgorithm.tsx)、[时间线和分层封面](../content/narration/seed-geometry.json)均由项目制作。花盘是几何示意图。数列并不适用于每一个真实花盘，参见[向日葵螺线计数研究](https://pmc.ncbi.nlm.nih.gov/articles/PMC4892450/)。
- 实拍来自 Taurus Media Technik 的 [CC0 向日葵微距视频](https://commons.wikimedia.org/wiki/File:Video_Codec_Test_sunflower_1080p25.y4m.webm)。三段实拍使用不同的源时间区间，以 0.7 倍速播放。源片分辨率为 1920 × 1080。
- [风声](../scripts/sample/sound.mjs)和[拟音](../scripts/sample/field.mjs)使用固定种子的噪声、滤波和包络合成。没有使用原片声音或歌曲。
- [旁白脚本](../scripts/sample/speech.mjs)在本机运行 [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M)，使用 [sherpa-onnx 双语模型](https://k2-fsa.github.io/sherpa/onnx/tts/all/Chinese-English/kokoro-multi-lang-v1_0.html)。发布包不包含模型权重。详见[样片素材声明](../content/seed-geometry/ASSETS.md)。
