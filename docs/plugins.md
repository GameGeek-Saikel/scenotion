# Scenotion 插件

首次开发请先阅读[独立插件教程](./plugin-tutorial.md)。项目词典和地区版本见 [CLIFF 本地化指南](./localization.md)。

在首页点击右上角的拼图图标。在项目工作区点击左上角的 **Scenotion**，再点击项目卡片底部的 **插件管理**。在 **帮助** 菜单中查看和修改快捷键。面板停靠、颜色和动效设置见[工作区与控件](./interface.md)。

首次启动默认启用所有内置插件。如果本地代码导致页面无法使用，打开 `/?safe=1`，停用对应插件后保存。安全模式只在当前编辑器页面跳过本地插件，不会更改项目文件。

Scenotion 核心负责[自定义 Motion Canvas TSX 场景](./ai.md#原生-motion-canvas-代码)的编译、预览和导出。二维场景可以独立运行。使用 Three.js 或数学模块时，启用对应扩展并在场景的 `requires` 中声明。通过 MCP 创作时还需启用 **AI 视频制作**。

## 恢复项目库和剪辑工作区

停用 **界面外观** 后，首页显示 Motion Canvas 的项目列表，项目使用原生编辑器。

1. 点击 **项目** 标题右侧的拼图按钮，打开 **插件管理**。如果已在原生编辑器中，点击左侧设置图标下方的拼图按钮。
2. 在首页打开插件管理时，设置对所有项目生效。在编辑器中，选择 **全局** 恢复项目库，或选择 **当前项目** 只恢复该项目的剪辑工作区。
3. 启用 **界面外观**，点击 **保存并重载**。

## 配置和恢复

- **全局** 设置所有项目的默认组合。**当前项目** 只记录与全局设置不同的开关。选择 **恢复跟随全局** 可移除覆盖。
- 按分类筛选，或输入名称、功能、ID 和作者搜索。例如，搜索 `ProRes` 可以找到 **格式拓展**。
- 在 **概览** 中点击截图放大。用左右方向键或箭头翻页，点击大图或按 **Esc** 返回。图片下方的圆点可以直接跳到对应截图。
- 点击分组标题旁的按钮切换整组。启用插件会同时启用必需依赖。停用基础插件会停用依赖它的功能。保存前请检查联动开关。
- 点击 **保存组合** 命名当前选择，然后保存并重载。在 **插件组合** 中选择组合，检查列表中标记的开关和底部的增减项，再点击 **保存并重载**。组合只保存开关，不改变插件参数、代码和授权。**默认组合** 启用全部内置插件并停用本地插件。
- 选中列表中的插件，查看 **概览**、**配置** 和 **依赖**。外观与界面语言共用偏好设置，适用于本机所有项目。**音频轨道拓展** 和 **视频本地化** 可打开项目设置中对应的页面，使用该页面的保存按钮。代码片段的参数在检查器中编辑。
- **偏好设置 → AI 视频制作** 与该插件的全局配置同步。接入档位默认选 Pro，切换到 Flash 后请重连 MCP 客户端。详见[接入档位](./ai.md#选择接入档位)。
- 第三方插件的配置按字段继承全局值。在 **当前项目** 中点击字段旁的重置按钮可恢复继承。项目文件 `project.scenotion` 中的可选字段 `plugins` 和 `pluginSettings` 分别保存开关和参数覆盖。旧项目无需迁移。内置演示项目的覆盖和全局设置保存在用户目录下的 `.scenotion/plugins.json`。设置 `SCENOTION_DATA_DIR` 可指定独立的数据根目录。
- 项目缺少插件时，点击警示图标查看原因。重新安装缺失的本地包，或点击 **恢复** 启用已安装的依赖。原有参数、片段、语言和旁白仍留在项目里。无法处理的画面或效果不参与预览，请恢复后核对。
- 预览和交付使用同一套项目配置。变更活动插件、版本或代码内容会改变项目修订标识。请重新添加受影响的队列任务。

| 插件 ID | 提供的功能 | 停用后的行为 |
| --- | --- | --- |
| `scenotion.mixer` | 音频轨道拓展。调音台、通道效果器、预设、监听、响度表 | 保留基础播放与静音。已有混音参数受到保护，含混音的音频导出需要恢复插件 |
| `scenotion.video-tracks` | [视频轨道拓展](./narration.md#调整视频轨道和视频总线)。单轨和视频总线的位置、缩放、宽高、旋转和不透明度 | 暂停预览轨道变换，保留并保护参数。仍可编辑片段、轨名和可见性。项目保存了轨道变换时，导出视频须恢复插件，单独导出音频不受影响 |
| `scenotion.appearance` | 界面外观。工作区布局、卡片、控件、SVG 路径、字体和操作偏好 | 显示原生项目列表和编辑器。可通过拼图按钮[恢复项目库和剪辑工作区](#恢复项目库和剪辑工作区) |
| `scenotion.code` | 代码演示动效包。七个[预设](./ai.md#查找插件和动效预设)演示代码高亮、对比、滚动、切换文件和注释 | 隐藏演示预设，已有预设片段需要恢复插件才能导出。自定义 TSX、Three.js 和数学场景不受影响 |
| `scenotion.three` | [三维动效扩展](./motion.md)。Three.js 几何体、材质、镜头和灯光 | 保留项目场景。渲染 3D 图层、光线或体素前须恢复插件 |
| `scenotion.math` | [数学与算法动效包](./motion.md)。公式推导、坐标系、函数和算法步骤 | 保留项目场景。渲染数学图层、光线或体素前须恢复插件 |
| `scenotion.cliff` | CLIFF 1.2 文档解析、继承、格式校验和本地化服务，兼容导入 1.1 | 界面语言和视频本地化同时停用 |
| `scenotion.ui-locales` | 界面语言。支持十种内置语言和项目级 CLIFF 词典 | 使用构建时提取的简体中文 |
| `scenotion.video-locales` | 视频本地化。地区字幕、旁白、动效和素材映射，依赖 CLIFF | 仅编辑或导出项目原语言 |
| `scenotion.color` | [色彩管理与调色](./grading.md)。输入与输出色彩空间、3D LUT、片段和时间线节点、局部校正、画廊和示波器 | 隐藏调色页，保留项目数据，预览跳过调色。保存了节点的项目需恢复插件才能导出视频，独立音频不受影响 |
| `scenotion.hardware` | 硬件加速。检测和选择 GPU，配置导入、代理、预览、导出编解码和预渲染缓存 | 使用 CPU，保留设备偏好和代理功能。画布和界面的 WebGL 不受影响 |
| `scenotion.ai` | [AI 视频制作](./ai.md)。外部 MCP 接入、制作时间表、素材交接、剪辑与审片 | 关闭对应范围内的 AI 工具，保留工程内容和手动编辑能力 |
| `scenotion.storyboard` | [脚本与分镜](./storyboard.md)。项目共用的文稿、镜头顺序、素材参考和时间尺标记 | 隐藏脚本页和参考标记，保护已保存的草稿。普通标记与已经加入的音轨照常使用 |
| `scenotion.cover` | [封面制作](./cover.md)。分层画布、视频取帧、动效定格、多语言和多比例导出 | 隐藏封面页和取帧入口。保留封面设计，停止随视频附带封面 |
| `scenotion.effects` | [特效库](./effects.md)。视频与音频转场、语言覆盖、第三方特效包 | 隐藏特效库，保护已有转场设置。交付使用这些转场的版本前需恢复插件 |
| `scenotion.formats` | 格式拓展。增加导入格式、交付容器、编码和预设，提供 AVIF 和 JPEG XL 图片编解码，启用 ProRes 422 Proxy / LT 和 DNxHR LB / SQ 代理与缓存 | 代理和缓存使用 H.264。新导入和交付支持 MP4（H.264/AAC）、MP3、WAV（PCM）、AAC（`.aac` 和 `.m4a`）。封面可用 PNG、JPEG、WebP。已有素材仍可使用 |

**硬件加速** 和 **格式拓展** 可以独立使用。只启用硬件加速时，可在支持的显卡上编码 H.264。只启用格式拓展时，可用 CPU 导出 ProRes 等格式。设置设备时，在硬件加速插件中打开 **配置**。选择输出格式时，打开 **交付**。导入时会同时检查文件扩展名、容器和实际编码。

[自动色彩管理](./grading.md)按素材标签转换到工作空间，允许逐素材手动覆盖。工作色域和动态范围独立设置。旧项目无需手动升级。

新建项目共用本机缓存预算，请在 **硬件加速 → 配置** 中进入资源设置。内置演示可在项目设置中单独调整。启用硬件加速后，为预览缓存设置非零容量，暂停并在时间轴点击预渲染按钮。缓存从播放头开始，按画布像素数和每像素 4 字节估算帧数。跳转或开始播放时停止后台预渲染。修改项目、切换语言、画布尺寸或帧率后重新生成。成片导出不读取预览缓存。

## 安装本地插件

选择 **添加目录** 或 **导入 ZIP**。目录根部需要一个 `plugin.json`。ZIP 可以包含一层外部目录。每包最多 256 个条目，上传和解压后的内容分别最多 8 MiB。使用 UTF-8 文本文件和 PNG、JPEG 或 WebP 预览图。避免包含开发缓存、密钥和无关文件。

资源包可以只提供清单。例如以下文件覆盖当前编辑器的强调色和面板默认宽度。用户已经保存的面板宽度优先于默认值。

```json
{
  "id": "studio.indigo",
  "name": "Indigo",
  "version": "1.0.0",
  "api": "^1.0.0",
  "category": "界面",
  "group": "工作环境",
  "resources": {
    "appearance": { "accent": "#9999fa", "materials": 22, "inspector": 28 }
  }
}
```

安装后启用插件，点击 **保存并重载**。再次导入相同 ID 可更新。本地卸载会取消注册，原始目录、压缩包和已缓存的内容快照会保留。

### 清单

- `id` 使用小写 ASCII 分段名称，例如 `studio.review`。`scenotion.` 仅供内置插件使用。每个 ID 同时安装一个版本。
- `version` 是插件的 SemVer 版本。`api` 是支持的宿主 API 版本范围。当前 API 为 `1.0.0`。
- [`transitions`](./effects.md#开发特效包) 声明转场预设和参数，依赖 `scenotion.effects`。视频算法在渲染入口中用 `ctx.transition` 注册，音频曲线在清单中定义。
- `category` 用于筛选，`group` 用于批量切换。`description` 可选。
- 可在 `author` 中填写作者名，最多 100 个字符。插件列表和详情页在名称下方显示版本号和作者名，省略 `author` 时只显示版本号。
- 可在 `icon` 中指定包内 PNG、WebP 或 JPEG 图标，例如 `"icon": "images/logo.png"`。路径相对于清单。建议使用透明背景的正方形图标，在 36 和 50 像素下检查明暗背景的对比度。未指定图标时显示默认扩展标志。
- `requires` 和 `optional` 均为插件 ID 到版本范围的映射，例如 `{ "scenotion.code": "^1" }`。可选依赖不强制启用。`conflicts` 是互斥 ID 数组。版本不兼容、必需依赖缺失、循环依赖或互斥冲突会阻止保存。
- `resources.appearance` 支持[外观配置字段](./plugin-tutorial.md#1-用配置调整剪辑台)。不会加载远程字体。
- `replaces` 和 `shortcuts` 声明独占的视图和快捷键。两个启用的插件不能占用同一项。未声明替换的 `ctx.view` 组件可以按依赖顺序包裹原视图。
- 启用兼容的可选依赖后，宿主会尽量先加载它。可选依赖缺失、版本不匹配或成环时显示警告。
- `resources.ui` 包含 `locale`、`name` 和 `messages`。键对应核心或内置插件词典的 Workspace ID。缺失文案回退到中文。
- `resources.video` 包含 `locale` 和 `messages`。键对应核心或内置插件词典的 Scenes ID，双下划线还原为句点。在项目设置中添加相同的语言标签后即可选择。
- 外观和视频资源优先使用已选的能力提供者，未指定时使用默认插件。界面资源默认依赖 `scenotion.ui-locales`。语言标签使用规范的 BCP 47 形式。资源按依赖顺序应用，后应用的同名值优先。

### 详情、预览和选项

在 `plugin.json` 中加入以下可选字段。将示例中的文件名和网址替换为自己的图片。

```json
{
  "description": "在视频上显示标注。",
  "details": "### 标注工具\n\n在**配置**中调整位置与大小。\n\n![效果](images/demo.png)",
  "previews": ["images/demo.png", "https://example.org/preview.webp"],
  "settings": {
    "visible": { "type": "boolean", "label": "显示标注", "default": true },
    "size": { "type": "number", "label": "字号", "min": 10, "max": 72, "default": 24 },
    "text": { "type": "string", "label": "内容", "default": "" },
    "position": { "type": "select", "label": "位置", "options": ["顶部", "底部"], "default": "底部" }
  }
}
```

- `details` 最多 32,768 个字符，支持常用 Markdown 标题、段落、列表、引用、强调、代码、HTTPS 链接和图片。原始 HTML 按文字显示。
- `previews` 最多 12 张图片。包内路径相对于清单。打开概览或切换图片时，浏览器自动请求对应的 HTTPS 图片，不发送来源页地址。远程图片服务会收到请求。包内图片随插件快照保存，计入包大小。
- `settings` 最多声明 64 个字段。每个字段必须提供标签、类型和有效默认值，可用 `description` 补充说明。文本值最多 1,024 个字符。配置以明文保存，避免填写密码和令牌。
- 声明 `"api": "^1.0.0"` 后，可在浏览器入口读取 `ctx.settings`，在导出检查中读取 `job.settings`，在离线混音工厂的第四个参数读取同一套值。项目覆盖优先，其次是全局值和清单默认值。插件升级后，宿主会忽略不再匹配字段声明的旧值。

### 可信代码

先查看 [完整示例](../examples/plugins/studio-tools/plugin.json) 和 [TypeScript 接口](../src/plugins/sdk.ts)。将 `examples/plugins/studio-tools` 作为目录导入，即可测试界面命令、逐帧叠加和导出检查。除 AudioWorklet 外的入口均使用 ES 模块默认导出，可使用相对路径引用包内的 JS、TS 或 JSON。类型导入在编译时移除。宿主不执行 npm 安装脚本。

| 入口 | 何时调用 | 接口 |
| --- | --- | --- |
| `entries.shared` | 首页、项目预览和无头渲染启动时 | 返回供依赖插件访问的共享服务 |
| `entries.editor` | 首页或交互式工作区启动时 | `ctx.command(title, callback)` 在插件管理页注册命令 |
| `entries.render` | 项目预览和无头渲染启动时 | `ctx.onFrame(({ context, seconds, locale }) => …)` 默认在调色后、字幕前同步绘制，第二个参数还可选 `beforeColor` 或 `afterCaptions`。自动管理模式下默认在透明 sRGB 图层绘制。要读写工作画面，请将第三个参数设为 `"working"` |
| `entries.worklet` | 调音台为实时音频创建上下文时 | 在 `install` 中使用 `context.audioWorklet.addModule(ctx.workletURL)` 加载，模块调用 `registerProcessor` |
| `entries.mix` | 离线混音需要处理音频时 | 默认导出 `MixFactory`，接收采样率、通道设置和目标响度 |
| `entries.server` | 每项导出开始前 | 接收项目 ID、修订号、语言和活动插件 ID。抛出错误可阻止导出。支持 Node 内置模块的 `node:` 导入 |

浏览器入口可用 `ctx.service(id)` 获取已激活服务，使用 `ctx.onDispose(fn)` 注册清理操作。外观服务提供 `setAccent`、`setFont` 和遵循减少动态效果偏好的 `animate`。代码服务的 `load()` 按需加载 `plugins/code/src/core`。避免在帧回调中加载文件、解析清单或创建长期资源。

**仅授权已经审查的代码。** 浏览器入口和编辑器同源，`server` 和 `mix` 入口以当前用户的 Node.js 权限运行。工作线程用于限制长任务对服务器的影响，无法隔离恶意代码。检查页显示入口和清单与编译结果的 SHA-256 摘要。更换内容需要重新授权。项目不能携带插件入口或自行授予信任。项目中的[原生 TSX 动效](./ai.md#原生-motion-canvas-代码)在独立的离线浏览器中运行。浏览器入口的异步启动超时为 10 秒，服务端检查超时为 15 秒。主线程上的同步死循环仍需通过安全模式恢复。

### 覆盖默认功能

内置插件和本地插件使用同一份 [Context 和能力接口](../src/plugins/sdk.ts)。宿主按依赖顺序加载入口。对同一插件，浏览器依次调用适用的 `shared`、`render`、`editor`，最后一个非空返回值成为该插件的服务。所有入口都成功后才发布注册结果。启动失败会逆序调用已登记的清理函数，并阻止依赖项启动。

- 在清单的 `provides` 数组中声明 `appearance`、`audio`、`video` 或 `color`，再在入口中调用 `ctx.provide(kind, value)`。一个插件可以提供多种能力。每种能力、每个动效名称只能有一个启用的提供者。替换时在同一次保存中停用原插件并启用新插件。
- 在 `render` 入口用 `ctx.provide("color", { apply, settings })` 注册调色。预览和导出在 `beforeColor` 和 `afterColor` 阶段之间调用 `apply(context, project, settings)`。可选的 `settings` 组件用于编辑项目设置。
- 使用 `ctx.intercept` 处理顶栏和视图菜单中的剪辑面板开关（`pane.materials`、`pane.fxLibrary`、`pane.preview`、`pane.inspector`、`pane.timeline`）。标记入出点使用 `markIn`、`markOut`，时间码定位使用 `gotoTimecode`，适应时间轴使用 `fitTimeline`。拦截交付时请同时考虑常规入口和标记范围入口。参见[插件教程](./plugin-tutorial.md)。
- 在 `editor` 入口提供外观设置、布局比例和主题切换方法。使用 `ctx.style(css)` 注册随插件清理的样式。偏好设置的键使用插件自己的命名空间。空的 `options` 数组表示开关，值为 `on` 或 `off`。
- 在 `editor` 入口通过 `ctx.language(locale, name, messages)` 增加界面语言。简体中文为保留的恢复语言。通过 `ctx.h` 和 `ctx.hooks` 使用宿主的 Preact。
- 在 `render` 入口提供视频语言列表、资源注册方法和可选的项目设置组件。使用 `ctx.sceneMessages(locale, messages)` 注册场景译文。可以根据 `ctx.exporting` 跳过交互组件。默认的两个本地化插件均在清单中依赖 CLIFF，使用 `ctx.service("scenotion.cliff")` 获取解析器。
- 在 `editor` 入口提供调音台组件、工作线程安装函数与节点工厂，并声明 `worklet` 和 `mix` 两个入口。检查器收到轨道、通道参数、锁定状态和保存回调。项目中的调音台组件还可在挂载后调用 `await ctx.audioHost()` 访问电平、监听、预设和保存状态。参考 [实时处理器](../plugins/mixer/src/worklet.ts) 的消息格式和 [离线工厂](../plugins/mixer/src/mix.ts)。本地离线处理器在独立工作线程中为每个通道创建一次，按块原地修改 PCM 数据。
- 在清单的 `motions` 数组中声明动效名称。新名称使用 `插件ID/素材名`，便于卸载后识别所属插件。也可以声明内置代码动效的原名来接管现有片段。在 `render` 入口注册按需执行的加载函数。可通过[动效服务](./motion.md#为插件提供预设)创建场景。下面的示例对应 `"motions": ["studio.demo/Box"]`。

```js
export default function activate(ctx) {
  ctx.motion("studio.demo/Box", async () => {
    const { core, two } = await ctx.motionCanvas();
    return two.makeScene2D(function* (view) {
      view.add(new two.Rect({ width: 120, height: 120, fill: "#63e4be" }));
      yield* core.waitFor(1);
    });
  });
}
```

### 停用和加载边界

保存并重载后，编辑器只启动已解析且启用的插件。首页跳过项目渲染入口，无头交付跳过编辑器入口。插件管理仍需读取清单，基础剪辑仍使用工程数据类型、校验规则、中文界面和原语言场景词典。旧版安装首次读取时会从快照提取清单，此后保存配置会单独存储清单。停用不会删除快照、浏览器缓存或已编译的文件。

Vite 的依赖预处理和独立 Motion Canvas 示例构建可包含插件依赖。项目开关控制 Scenotion 编辑器、预览和交付时的运行路径。独立构建不读取用户的项目插件组合。

## 设计依据和验证

模块职责和测试命令见[宿主维护指南](./plugin-maintenance.md)。

- [Motion Canvas 插件](https://motioncanvas.io/docs/plugins/)将 Vite 服务端和浏览器运行时分开。Scenotion 在相同边界上增加预览和交付共用的渲染入口，保留现有 UI fork。
- [VS Code 清单](https://code.visualstudio.com/api/references/extension-manifest)和[激活事件](https://code.visualstudio.com/api/references/activation-events)区分静态贡献、组合和运行时激活。调音台组件和代码场景使用 [Vite 动态导入](https://vite.dev/guide/features.html#glob-import)。
- [IntelliJ 可选依赖](https://plugins.jetbrains.com/docs/intellij/plugin-dependencies.html#optional-plugin-dependencies)和[动态插件生命周期](https://plugins.jetbrains.com/docs/intellij/dynamic-plugins.html)说明依赖联动与卸载清理的边界。Scenotion 按依赖顺序激活，重载时按相反顺序清理。
- [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorkletProcessor/process)在音频线程上同步处理数据块。插件解析在启动和配置变更阶段完成，音频线程继续使用专用处理器。
- [OWASP 文件上传建议](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)和 [Node.js 权限模型](https://nodejs.org/api/permissions.html)指导包大小限制、内存解包和代码信任边界。

运行 `npm test`、`npm test -- types` 和 `npm run build`。运行 `npm test -- plugins` 验证目录、ZIP、授权、组合、项目覆盖、缺失恢复、停用后的网络请求、第三方替换和实际导出。浏览器测试使用单独的临时项目。
