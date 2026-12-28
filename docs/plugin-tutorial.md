# 从外观包到自定义工作区

这篇教程使用插件 API 1.0.0。先运行 `npm run serve`，新建空项目。打开左上角 **Scenotion → 插件管理**。以下示例都可以直接用 **添加目录** 导入。只想试用时，安装后切换到 **当前项目**，勾选插件，再点击 **保存并重载**。

要制作视频转场或音频交叉淡化，请参阅[开发特效包](./effects.md#开发特效包)，并导入 [Iris 示例](../examples/plugins/iris)。

## 1. 用配置调整剪辑台

导入 [studio-profile](../examples/plugins/studio-profile/plugin.json) 所在的目录。确认检查器在左侧、播放图标有一条竖线、卡片圆角变小。如果没有变化，请在 **依赖** 中检查 **界面外观** 是否启用。

复制示例目录，修改 `id` 和 `name`，在 `resources.appearance` 中设置下表的字段。导入新目录后停用旧示例，便于比较效果。使用相同 ID 导入会更新已安装版本。

| 设置 | 作用 |
| --- | --- |
| `colors` | 从 [paletteKeys](../src/plugins/manifest.ts) 选择颜色，值为六位十六进制色。未指定的颜色沿用当前主题 |
| `cards`、`density` | `flat` 或 `raised` 控制卡片边框和阴影，`compact` 或 `comfortable` 调整间距 |
| `radius`、`controlRadius` | 卡片圆角 0–32 像素，控件圆角 0–24 像素 |
| `font`、`fontSize` | 本机字体名称，正文字号 11–18 像素 |
| `icons`、`iconSize` | Lucide 图标名映射到 24 × 24 坐标系中的 SVG 路径数据，尺寸 12–26 像素。只填路径的 `d` 值 |
| `materials`、`inspector` | 素材栏和检查器各自占工作区宽度的百分比，范围为 14–46。项目素材和特效库共用素材栏宽度 |
| `fxLibrary`、`timeline` | 特效库和时间轴各自占所在栏高度的百分比，范围为 18–74。拖动分隔线保存的尺寸优先于外观包设置 |
| `inspectorSide`、`controls` | 检查器用 `left` 或 `right`，面板标题栏方向用 `start` 或 `end` |
| `keys`、`maximize` | [Scenotion 默认键位](./narration.md#时间轴快捷键)沿用兼容标识 `resolve`，经典键位用 `classic`。双击最大化用 `doubleClick` 或 `disabled` |

外观包按依赖顺序覆盖偏好中的同名字段。配色和图标逐项合并。资源包不执行脚本。需要自定义拖放手势、改变组件层次或组合多个窗口时，使用代码入口。

停用 **界面外观** 和接管工作区的代码插件后，默认打开 Motion Canvas 的项目列表和编辑器。点击拼图按钮可[恢复项目库和剪辑工作区](./plugins.md#恢复项目库和剪辑工作区)。

## 2. 接管整个项目页面

读完 [清单](../examples/plugins/review-workspace/plugin.json) 和 [入口](../examples/plugins/review-workspace/editor.ts)，再导入 `review-workspace`。这个插件需要代码授权。预览后按空格键播放或暂停，按左右方向键逐帧查看。底部拼图按钮可以重新打开插件管理。

1. 在清单的 `entries.editor` 声明入口。在 `replaces` 中声明 `workspace`，并用 `shortcuts` 声明需要独占的按键。插件之间的重复声明会阻止保存。
2. 编辑器也会在首页激活入口。仅处理项目的插件可以在 `!ctx.project` 时返回。项目页需要注册声明的项目视图和快捷键，首页需要注册声明的 `home`。
3. 激活时调用 `ctx.view("workspace", Review)` 注册组件。用宿主的 `ctx.h` 和 `ctx.hooks` 创建界面。在组件挂载后读取 `await ctx.editorHost()`。同一个宿主提供播放器、预览画布、插件入口、项目快照、撤销、重做、保存和语言切换。
4. 使用 `await host.edit(script => { … })` 修改项目。先核对 `host.current()` 中的片段 ID，避免直接改写快照。通过 `ctx.onDispose(fn)` 清理定时器和订阅。

### 在页头添加编辑页

启用界面外观插件后，在插件的 `editor` 入口调用 `ctx.editorPage`。每个页面使用插件内唯一的 ID，可包含字母、数字、下划线和连字符。标签使用界面词典翻译，建议用中文默认文案作为插件自定义键，方便缺少翻译时回退。

```ts
ctx.language("en-US", "English", { "脚本编辑": "Script editor" });
ctx.editorPage("script", "脚本编辑", ScriptEditor, "file");
```

第四个参数指定标签图标，可选 `file`、`image`、`video`、`palette` 或 `layout`，默认为 `layout`。第五个参数控制位置。默认值 `afterVideo` 把标签放在 **视频** 右侧，`beforeVideo` 放在左侧。

要把页面操作和面板开关放进现有页头，可将第五个参数写成 `{ position: "beforeVideo", tools: PageTools, panels: PanelMenu }`。`tools` 组件显示在 **视图** 按钮旁。`panels` 组件在 **视图** 菜单中提供面板选项，宿主提供全屏操作。切换到其他页面时，这两个组件都会卸载。撤销、重做和保存由页头项目菜单提供。仅需面板开关时可以省略 `tools`，参见[脚本与分镜入口](../plugins/storyboard/src/editor.tsx)。

在 **视频** 右侧增加工作区时使用 `position: "afterVideo"`。参见[封面制作入口](../plugins/cover/src/editor.tsx)。

切换页面会暂停播放并卸载原页面组件。用 `ctx.editorHost()` 访问当前项目，将未提交的草稿保存在组件外。插件停用并重载后，对应标签自动移除。

## 3. 只改一个面板或一条命令

从清单中移除对应的 `replaces` 项，注册的组件就能收到原内容。下例可放在 `editor` 入口内。

```ts
ctx.view("preview", ({ children }) =>
  ctx.h("section", { class: "my-preview" }, children));

ctx.intercept((command, next) => {
  if (["delivery.open", "delivery.range"].includes(command) && !window.confirm("进入交付页面？")) return;
  next();
});
```

可以包裹或接管的视图有 `home`、`workspace`、`appbar`、`materials`、`effects`、`preview`、`inspector`、`timeline`、`delivery`、`editTools`、`transport` 和 `paneHeader`。启用特效库时显示 `effects` 视图。每个视图只允许一个替换者。依赖先装入，后加载的包裹组件位于外层。

- `ctx.intercept` 可处理接入命令分发的播放、剪辑、历史记录、保存和交付等操作。调用一次 `next()` 继续执行，省略调用即可拦截。剪辑命令名见[键位表](../editor/workspace/keymap.ts)。常规交付、带范围交付和返回剪辑分别使用 `delivery.open`、`delivery.range` 和 `delivery.close`。
- `ctx.shortcut("Mod+Shift+KeyP", "预览", run)` 需要清单中的同名声明。`Mod` 表示 Ctrl 或 Command。斜杠和反斜杠分别写作 `Slash` 和 `Backslash`。例如，声明 `Mod+Slash` 可接管默认的循环快捷键。快捷键优先于默认键位，在输入框、弹窗和输入法组字期间让出焦点。
- `ctx.onInput(event => …)` 在捕获阶段接收键盘、指针、滚轮和拖放事件。返回 `true` 会阻止默认行为和后续处理。请主动避开文本输入和插件管理弹窗。后加载的插件先处理。
- 在 `render` 入口使用 `ctx.onFrame(draw, phase)` 选择 `beforeColor`、`afterColor`（默认）或 `afterCaptions`。音频处理和导出检查见[插件参考](./plugins.md#覆盖默认功能)。

### 拦截剪辑操作

`ctx.intercept` 接收命令名和继续执行的函数。它适合用来禁止某项操作、记录调用或接管流程。若需要自定义参数表单或拖动行为，可组合视图替换和 `ctx.onInput`。命令回调没有片段对象或鼠标坐标。

| 操作 | 命令名 |
| --- | --- |
| 复制、剪切、覆盖粘贴、插入粘贴 | `copyClips`、`cutClips`、`pasteClips`、`insertClips` |
| 打开目标轨道或属性选择框 | `pasteTo`、`pasteAttributes` |
| 进入修剪模式、开始滚动修剪、滑移或滑动 | `trim`、`trim.roll`、`trim.slip`、`trim.slide` |
| 曲线显示、添加、移动或移除曲线上的点 | `curves`、`curve.add`、`curve.move`、`curve.delete` |
| 视频缩略图、波形显示比例 | `timeline.filmstrip`、`timeline.waveScale` |
| 打开源监视器、设置素材入点或出点 | `source.open`、`source.markIn`、`source.markOut` |
| 清除素材入点、出点或整个范围 | `source.clearIn`、`source.clearOut`、`source.clearRange` |
| 插入素材、覆盖已有片段或替换所选画面 | `source.insert`、`source.overwrite`、`source.replace` |

一次修剪手势只在开始时触发对应命令。取消拖动不会写入剪辑记录。源监视器与时间轴的标记命令相互独立。

## 4. 排查问题

必需依赖使用 `requires` 和语义化版本范围。可选服务放在 `optional`，使用前检查 `ctx.has(id)`。在插件管理中查看缺失依赖、循环、互斥和重复占用的视图或按键。

入口激活失败时，宿主撤销尚未发布的注册并跳过依赖方。组件渲染失败时，对应视图会回退原内容。授权的代码可以修改同源页面，服务端入口具有本机用户权限。仅安装已审查的代码。遇到无法操作的页面，在项目网址添加 `?safe=1`（已有查询参数时用 `&safe=1`），停用出错的插件并保存。

运行 `npm test -- localization` 可在临时项目中验证两个示例和故障恢复。完整类型见 [Context](../src/plugins/sdk.ts)、[EditorHost](../src/plugins/extensions.ts) 和[清单校验](../server/pluginPackage.ts)。
