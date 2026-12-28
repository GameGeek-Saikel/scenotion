# 插件宿主维护指南

适用版本为插件 API 1.0.0。开发本地包请参阅[插件教程](./plugin-tutorial.md)，制作地区版本请参阅[CLIFF 指南](./localization.md)。

## 内置插件包

每个内置插件占用一个 `plugins/<slug>/` 目录。参阅[封面插件](../plugins/cover/README.md)和[调音台清单](../plugins/mixer/plugin.json)。

- `plugin.json` 中的 ID 必须是 `scenotion.<slug>`。保持 `builtin.key` 和 `builtin.order` 唯一且稳定，避免改变宿主引用和默认加载顺序。
- 在 `entries` 中声明所需的 `src/editor.tsx` 或 `src/editor.ts`、`src/render.ts`、`src/shared.ts`、`src/server/index.ts`、`src/mix.ts` 和 `src/worklet.ts`。路径相对于包根目录。
- 在 README 中说明用法。清单引用 `icon.svg`、可选的 `icon-light.svg` 和 `previews/*.png`。预览图的文件名对应 Workspace 组的 `pluginShot_*` 文案，连字符转换为下划线。
- 在 `locales/<语言>/<slug>.cliff` 维护 MF2 译文。Manifest 组提供显示名称、分类、描述和设置标签。

在仓库根目录运行 `npm run catalogs:extract` 检查引用，运行 `npm run catalogs:sync` 增量同步并生成注册表。运行 `npm run catalogs:export` 导出全部词典。修改清单后重新生成注册表并重启开发服务器。

内置插件可以调用宿主内部接口。安装外部插件仍使用独立的包校验和权限检查。外部包不能声明保留的 `scenotion.` ID。

## 从清单到渲染

| 入口 | 职责 | 修改时优先验证 |
| --- | --- | --- |
| [manifest.ts](../src/plugins/manifest.ts) | 宿主类型、默认选择和资源隐含依赖 | 同步更新[包校验](../server/pluginPackage.ts)、详情文案和[插件参考](./plugins.md) |
| [resolve.ts](../src/plugins/resolve.ts) | 预检必需依赖、版本、循环、互斥和独占项，安排可选依赖 | 缺失插件、批量开关、替代提供者、项目覆盖 |
| [activate.ts](../editor/plugins/activate.ts) | 分目标装入、暂存注册、发布服务、失败清理 | 首页、项目、无头导出和安全模式分别检查 |
| [extensions.ts](../editor/plugins/extensions.ts) | 组装视图、捕获输入、分发命令、处理错误 | 组件抛错后原界面能否操作，键位是否释放 |
| [sdk.ts](../src/plugins/sdk.ts) | 第三方代码可以依赖的宿主契约 | 将新能力放到明确的生命周期中，加入示例和测试 |
| [pluginPolicy.ts](../server/pluginPolicy.ts) | 写入时校验停用插件的项目数据 | 停用后保存无关设置，重新启用后检查原数据 |
| [localizedMedia.ts](../src/narration/localizedMedia.ts) | 复制语言相关字段、绑定地区素材、分割时继承 | 同一项目切换语言、预览、导出、重新关联 |
| [cover.ts](../src/narration/cover.ts) | 共享封面、尺寸适配、语言覆盖和独立副本 | 编辑器、项目库和正式导出都使用 `localizedArt`。测试停用和恢复格式拓展后的输出 |
| [previewCache.ts](../plugins/hardware/src/previewCache.ts) | 控制缓存任务和取消，按尺寸折算容量 | 前台跳转优先，导出和交互草稿跳过缓存 |
| [previewAcceleration.ts](../server/previewAcceleration.ts) | 按插件、设备选择和探测结果配置时间轴缓存 | 专业格式由格式拓展控制，硬件路径失败时保留已完成的分段 |
| [cacheFrames.ts](../editor/narration/cacheFrames.ts) | 用 WebCodecs 编码或用 WebGL 2 生成 4:2:2 像素 | 限制排队帧数，按时间轴顺序提交，保留原始 RGBA 回退路径 |

保留 `scenotion.mixer`、`scenotion.video-tracks` 和 `scenotion.code` 作为稳定标识，显示名称由清单定义。现有项目、组合和缺失插件恢复逻辑依赖这些标识。

[视频轨道拓展](../plugins/video-tracks/src/render.ts)在渲染入口提供变换和按需加载的检查器。`videoTracks[i].transform` 随轨道排序，`videoMaster` 处理合成画面。两者跨语言共享。停用插件时保护这两处数据，保留轨道命名、显隐和片段编辑。保存过变换的项目须恢复插件才能导出视频。

[色彩管理](../plugins/color/src/render.ts)的渲染入口处理片段和时间线节点，[编辑器入口](../plugins/color/src/editor.tsx)按需装入调色页。`video[i].grade` 在转场前处理每个片段。自动管理模式在解码后将每个素材转换到工作空间。合成转场、轨道与总线后，按顺序处理项目 LUT、`timelineGrade`、独立字幕。调色草稿、旁路与选区预览只在本地监看时生效。保存新静帧和 LUT 引用时，校验项目媒体目录中的文件。停用时保护已有数据。

## AI 视频制作

[stdio 入口](../scripts/mcp.mjs)只负责 MCP 协议、资源和提示。工具定义和参数校验以 [tools.ts](../plugins/ai/src/server/tools.ts) 为准。编辑器和 AI 共用脚本格式、写入队列和素材校验。扩展操作时，在 [index.ts](../plugins/ai/src/server/index.ts) 中声明调用的授权类别，写入前校验修订并创建检查点。新工具同时更新[分步指南](../plugins/ai/src/server/guide.ts)和[操作文档](./ai.md)。

全局偏好和插件管理共用[配置控件](../editor/plugins/PluginFields.tsx)。MCP 在连接时读取全局档位。新增工具时补充 Flash 的详细调用说明，新增指南时同步更新 Pro 的文档索引。

[审批组件](../plugins/ai/src/editor.tsx)只在编辑器里加载。服务端按需加载内置入口，复用宿主的素材、录音和转写操作。第三方 server 入口仍按原有导出生命周期运行。CLIFF 解析和地区模板位于共享插件目录，浏览器与服务端使用同一套校验规则。

## 回归验证

使用 Node.js 22（至少 22.12）、24 或 26 及以上版本，在仓库根目录运行。浏览器测试使用临时项目。涉及显卡的测试结果与设备、驱动和本机编解码器相关。

| 命令 | 覆盖范围 |
| --- | --- |
| `npm run check:licenses` | 锁文件、直接依赖声明、需复核的传递依赖 |
| `npm test -- types` | 测试、编辑器、服务端和插件示例 |
| `npm test` | 数据模型、依赖解析、运行时、CLIFF、缓存和编码参数 |
| `npm run build` | UI 分支、场景类型和生产构建 |
| `npm test -- ai` | stdio 协商、精简发现、审批、图片与音视频回填、联动剪辑、CLIFF 和区间渲染 |
| `npm test -- motion` | 3D 与数学场景、插件服务、重复取帧、轨道锁、停用恢复和双语导出 |
| `npm test -- storyboard` | 脚本页、镜头顺序、关联音视频、标记悬浮与回跳、CLIFF、插件恢复和并发写入 |
| `npm test -- cover` | 分层编辑、撤销重做、动效取帧、语言独立、尺寸切换、图片编解码和项目库显示 |
| `npm test -- effects` | 拖放、时长、撤销、预览像素、语言覆盖、轨道锁定、SDK 示例包和实际音视频交付 |
| `npm test -- video-tracks` | 轨头和空白区选择、实时变换、撤销、锁轨、停用恢复、转场与双语导出像素 |
| `npm test -- grading` | 节点锁和快捷键、白平衡与自动校色、色轮和校色条、连续曲线、增减取样与蒙版优化、静帧、LUT、轨道锁、插件恢复和双语导出像素 |
| `npm test -- plugins` | 安装与授权、替代提供者、原生界面回退、色彩标记和交付 |
| `npm test -- localization` | 模板、项目译文、停用恢复、外观包、工作区接管和渲染异常 |
| `npm test -- workspace` | 多音流、剪辑、快捷键、预渲染、布局和导出 |
| `npm test -- codecs` | 本机可用的 CPU 和 GPU 编码路径 |

## 后续复核

- 发布安装包时，按目标平台检查随包的 FFmpeg、FFprobe、图标和字体。锁文件无法说明最终程序采用的构建选项。参考[第三方声明](../THIRD_PARTY_NOTICES.md)。
- 补充八种界面译文后，检查占位符、截断、字体覆盖和阿拉伯语的从右至左排版。当前只有语言入口和中文回退。
- 预览缓存预算按像素估算。评估内存时，另外测量解码器、临时画布和浏览器占用。性能对比应固定素材、帧率、分辨率和显卡。
- 运行 `node scripts/tests/test-preview-cache.mjs` 验证局部更新、媒体字节范围、格式拓展和软件回退。运行 `node scripts/tests/test-gpu-intra.mjs` 验证视频取帧、两种 GPU 编码和解码后的画面。全片和短片段测试见 [Seed Geometry 缓存测速](preview-benchmark.md)。
- 运行 `npm test -- managed-color` 检查浮点合成与 PQ、HLG 往返。运行 `npm test -- color-export` 检查导入和队列导出。实际监看效果还需在对应的 P3 和 HDR 设备上核验。
