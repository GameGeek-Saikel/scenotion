# Seed Geometry · 素材与来源

本样片的原创文稿、画面、字幕、分层封面、合成环境声和旁白录音，在权利人可处分的权利范围内以 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) 提供。向日葵微距实拍沿用原作者的许可。生成工具及其依赖沿用各自的许可证。CC0 声明不覆盖模型权重、字体文件、编辑器或第三方代码。

| 素材 | 来源 |
| --- | --- |
| 文字、分镜、双语字幕 | [原创脚本](../../content/seed-geometry/story.json)，24 个镜头 |
| 向日葵与蜜蜂微距实拍 | Taurus Media Technik，[Video Codec Test sunflower 1080p25.y4m.webm](https://commons.wikimedia.org/wiki/File:Video_Codec_Test_sunflower_1080p25.y4m.webm)，Wikimedia Commons 标注 CC0 1.0。第 1、3、22 镜使用同一原片的三个不同区间。 |
| 分镜参考图 | [24 张 PNG](Storyboard) 来自 MCP 对中文时间线的无字幕采帧。实拍镜头包含上列素材。 |
| 金色花盘与几何图形 | [Canvas 绘制](../../src/scenes/Phyllotaxis.tsx)及原创 SVG，图形参数保存在[项目脚本](../narration/seed-geometry.json) |
| 片名、代码、公式、数列与三维模型 | [片名动效](../../src/scenes/SeedTitles.tsx)、[代码演示](../../plugins/code/src/scenes/CodeSeedAlgorithm.tsx)、[数学和三维场景](../../scripts/sample/design.mjs)。侧视花盘含 89 颗花心和 34 片花瓣，球面由 110 个球体组成。 |
| 环境声与拟音 | [风声](../../scripts/sample/sound.mjs)、[气流与种壳触纸声](../../scripts/sample/field.mjs) 均由固定种子的噪声滤波、包络合成。媒体清单见 [videos.json](videos.json)。 |

## 实拍原片

离线播放使用项目内的 [H.264 副本](take-6485c9f7-ad3d-49ad-a79e-1aaf3719a807.mp4)，分辨率为 1920 × 1080，帧率为 25 fps。重建时，将 [原始 WebM](https://upload.wikimedia.org/wikipedia/commons/2/2b/Video_Codec_Test_sunflower_1080p25.y4m.webm) 保存为 `.cache/seed-sunflower.webm`。运行 `node scripts/sample/field.mjs` 检查 SHA-256、移除原声并准备两种拟音。原片 SHA-256 为 `e4848a0eec59fe29e287192596d186c1d2691f70aa2230b94f19c9faebf2f1eb`。
| 旁白 | 原创文本经本地 [Kokoro v1.0](https://huggingface.co/hexgrad/Kokoro-82M) 合成。中文使用 zf_xiaoxiao，英文使用 af_heart。见 [48 个录音条目](takes.json) |

## 合成记录

临时使用 sherpa-onnx-node 1.13.8 和 [sherpa-onnx 中英模型](https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_0.tar.bz2)。模型许可为 Apache-2.0，下载包 SHA-256 为 `554078e536e7f426be00f3bda601307dbc26b3baa3607af962abe61fe167c25c`。模型仅在制作时使用，安装和播放 Scenotion 不需要模型。

如需重新制作旁白，把模型解压到 `.cache/seed-tts/kokoro-multi-lang-v1_0`，在 `.cache/seed-tts` 中安装 `sherpa-onnx-node@1.13.8`。回到仓库根目录运行 `node scripts/sample/speech.mjs`。也可以指定语言或单条录音，例如 `node scripts/sample/speech.mjs zh-CN en-US/19`。脚本在临时目录中为“长段”和“数一数”等读法生成单独的发音表，保留原文和字幕。处理完毕后可移除临时模型目录。

[合成脚本](../../scripts/sample/speech.mjs)将单句限制在 8.5 秒内。[混音脚本](../../scripts/sample/sound.mjs)将旁白转换为 48 kHz，先高通滤波，再统一响度。准备好旁白、风声和实拍素材后，依次运行 `node scripts/sample/assemble.mjs` 和 `node scripts/sample/master.mjs`。前者通过 MCP 导入素材、剪辑、调色和设置封面。后者在独立临时库中复核轨道和总线，通过 MCP 抓帧、导入分镜参考图并回写模板。两个命令会更新仓库内的样片文件。
