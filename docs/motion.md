# 制作 3D 和数学动效

项目支持结构化场景和原生 TSX 场景。以下编辑器步骤适用于结构化场景。要用代码控制几何体、灯光、相机和时间，请通过 [MCP 创作原生动效](./ai.md#原生-motion-canvas-代码)。两种场景可以叠放在同一时间线上。

Scenotion 核心可以运行原生二维 TSX 场景。使用 ThreeStage 时启用 `scenotion.three` 并声明 `requires: ["scenotion.three"]`。使用 `@scenotion/math` 时同样声明 `scenotion.math`。代码演示动效包只提供七个演示预设。

在 **项目素材 → 动效** 选择 **3D** 或 **数学**，然后点击 **新建动效场景**。**三维动效扩展** 和 **数学与算法动效包** 默认启用，可以在一个场景里组合。纯数学图层可以单独使用。

三维动效扩展使用 [Three.js WebGPURenderer](https://threejs.org/docs/pages/WebGPURenderer.html)，优先使用 WebGPU，不可用时自动回退到 WebGL 2。场景预览显示实际使用的后端。导出进程会独立检测设备，抗锯齿和颜色细节可能受浏览器和驱动影响。

## 检查原生动效的 GPU 路径

调用 MCP 的 `native_motion`，选择 `debug`，检查每帧的 `backend`。使用 WebGPU 且浏览器允许查询设备信息时，`adapter` 会列出厂商、架构和是否使用回退适配器。纯二维场景显示 `Canvas2D`。

运行 `npm test -- core-motion` 可在临时项目中停用 `scenotion.code`，通过 Pro MCP 分别编写二维和 Three.js 场景，预览并导出 MP4。测试会解码成片，核对帧数、运动变化和取样画面。

普通工程、示例工程和独立 TSX 渲染器都默认开启 Motion Canvas 的 `experimentalFeatures`。代码演示预设通过绘制钩子调暗非焦点行。运行 `npm test -- code-focus` 可在两个工程入口分别检查代码替换前、替换中和替换后的行亮度。测试还会逐帧对照编辑器预览和导出的 MP4，每个入口检查 60 帧。

原生动效在离线沙箱内运行。浏览器从内存加载 HTTPS 文档，无需证书或外网。后台预渲染、时间轴审片和视频渲染通过专用通道传递 `ImageBitmap`。如果设备不支持这条路径，渲染器使用 PNG。排查兼容性时，可以在启动服务器前设置 `SCENOTION_NATIVE_BITMAP=0`。

在编辑器播放未缓存的 SDR 三维画面时，启用硬件加速插件且预览解码器允许硬件加速，可使用 WebCodecs 传输不超过 1080p 的 H.264 帧。WebGPU 会检查每一帧的透明度。带透明像素的图层、暂停精确取帧和 MCP 场景截图保留 PNG。视频导出和代理文件不使用这条有损监看路径。

运行 `node scripts/benchmark-native.mjs`，在独立项目库比较 Seed Geometry 的三种传输方式。测试记录首帧和后续 12 帧的平均耗时，并在计时结束前读取画布像素。结果只覆盖单个动效源到画布的过程，整条时间轴还需要合成、调色和编码。

## 编辑结构化场景

1. 输入场景名称和时长。在对象列表中添加几何体、灯光、公式或图形，选择对象调整参数。
2. 展开 **对象与镜头参数**，调整光照、材质或算法输入。点击 **动画步骤** 为当前对象生成首个步骤，展开步骤修改起点、时长、缓动和目标值。在 **JSON** 中添加更多步骤或修改对象 ID。拖动预览下方的滑块检查源画面。
3. 保存场景。点击素材或将它拖入视频轨道。可以多次使用同一个场景，分别修剪、变速或叠加特效。
4. 按需要编辑共享场景、另存副本或在 **特效 → 动效参数** 中单独修改选中的片段。

## 场景、引用和翻译

场景随视频项目保存在 `script.motionScenes` 中。片段的 `source` 和封面动效图层的 `code` 使用 `project/<场景 ID>`。编辑共享场景会更新所有引用。修改前检查锁定的轨道和现有片段的出点。必须先解除所有引用才能移除场景。停用所需插件后，场景数据会保留，恢复插件即可继续使用。

片段的 `variables` 可以覆盖 `color_<对象 ID>`、`scale_<对象 ID>`、`text_<对象 ID>` 和 `cameraFov`。这些值是动画的起点，步骤目标仍取自场景。灯光没有缩放参数，只有 `text` 对象有文本参数。使用 [CLIFF 的 Variables 区](./localization.md)翻译文字，例如片段 `intro` 的对象 `title` 对应 `intro__text_title`。更改对象 ID 时，一并更新步骤、片段参数和地区译文。

## 场景结构

下面的 JSON 可直接粘贴到场景编辑器。镜头与网格同时运动，第二秒开始交换等式两边。

~~~json
{
  "name": "圆的方程",
  "duration": 4,
  "camera": {"position": [0, 0, 5], "fov": 45},
  "objects": {
    "ring": {"kind": "mesh", "shape": "torus", "scale": 1.8},
    "rule": {"kind": "formula", "position": [0, 340, 0], "progress": 0,
      "lines": ["{{x^2+y^2}}{{=}}{{r^2}}", "{{r^2}}{{=}}{{x^2+y^2}}"]}
  },
  "steps": {
    "turn": {"target": "ring", "at": 0, "duration": 4, "to": {"rotation": [30, 45, 0]}},
    "move": {"target": "camera", "at": 0, "duration": 4, "to": {"position": [1, 1, 5]}},
    "swap": {"target": "rule", "at": 1, "duration": 1.5, "ease": "smooth", "to": {"progress": 1}}
  }
}
~~~

- `duration` 为 0.04 到 600 秒。省略 `background` 可保留透明背景。颜色使用 `#RRGGBB`。
- 每个场景支持 1 到 128 个对象和最多 512 个步骤。对象和步骤 ID 以小写字母开头，最多 32 个字符，可包含小写字母、数字和下划线。避开 `camera`、`prototype`、双下划线和保留名称。
- `at` 和 `duration` 使用源时间秒数。步骤按开始时间计算，同一目标的同一属性不能重叠。时长为 0 时瞬间切换。`ease` 默认 `linear`，还可使用 `smooth`、`in`、`out` 或 `hold`。
- `progress` 默认是 1。逐步绘制图形、展示运算或推导时，将初值设为 0 并添加到 1 的步骤。多行公式均匀分布在 0 到 1 之间。需要停顿时，例如三行推导，先推到 0.5，等待一段时间后再推到 1。
- 3D 使用 Three.js 世界坐标，`rotation` 为 XYZ 欧拉角，单位为度。镜头支持 `position`、`lookAt` 和 `fov`。给镜头添加步骤时须显式声明 `camera`。
- 先绘制 3D 场景，再按声明顺序叠加 2D 图层。2D 以 1920 × 1080 为参考画布，等比适配项目。对象的 `position` 为 `[x,y,0]`，原点在中心，向右、向下为正，`angle` 使用度。数学图内的数据坐标向上为正，`unit` 指每单位的参考像素数。

| 对象 | 参数和用途 |
| --- | --- |
| `mesh` | `shape` 可选 `box`、`sphere`、`cone`、`cylinder`、`torus`、`torusKnot`、`plane` 或 `icosahedron`。通过 `dimensions`、`roughness`、`metalness` 和 `wireframe` 调整形状及材质 |
| `light` | `type` 支持 `ambient`、`directional` 或 `point`。指定 `intensity`。添加第一盏灯后将替换默认布光 |
| `text`、`formula` | 使用 `text` 或 `lines`。公式采用受限 LaTeX，每行一步。用 `{{...}}` 标识连续两行中需要保留和移动的独立公式项。在 JSON 中用双反斜线转义 LaTeX 命令 |
| `axes`、`vector`、`circle` | 坐标轴指定 `x`、`y` 的范围及 `unit`。向量指定 `from`、`to` 和 `unit`。圆的 `radius` 使用参考像素 |
| `plot`、`function` | 折线使用 `points` 和 `unit`，可用 `closed` 闭合。函数指定 `unit`、`domain` 和 `fn`，支持 `sin`、`cos`、`exp`、`polynomial`。多项式的 `coefficients` 从常数项开始按升幂排列 |
| `array`、`matrix` | `values` 分别为数值数组和等长行组成的矩阵 |
| `fft` | 实数 `samples` 长度为 2 到 64 之间的 2 的幂。按位反转排序后展示每级蝶形运算 |
| `ray`、`voxels` | 需要两个插件。指定 `origin` 和非零 `direction`。光线使用 `spheres`、`bounces` 展示球面交点、法线和镜面反射。体素使用 `size` 指定三轴网格大小，按 DDA 顺序显示穿过的单元 |

完整字段见[场景校验规则](../src/motion/schema.ts)。外部模型可通过 [MCP 创建和复用动效](./ai.md#创建和复用动效)，场景编辑器和 AI 使用相同的数据格式。

## 使用 TypeScript 和 Motion Canvas

在 [项目场景文件](./narration.md#编写项目动效)里可以直接创建 Motion Canvas 节点。下面的片段假定已有 Three.js 的 `scene`、`camera` 和 `mesh`。从 [3D 包](../plugins/three/src/core/index.ts)导入 `ThreeStage` 和 `disposeMeshes`，从 `@motion-canvas/core` 导入 `createSignal` 和 `linear`。

~~~ts
const seconds = createSignal(0);
view.add(new ThreeStage({
  size: [1920, 1080], scene, camera, seconds,
  update: time => { mesh.rotation.y = time * Math.PI / 2; },
  release: () => disposeMeshes(scene),
}));
yield* seconds(4, 4, linear);
~~~

每次取帧都按绝对时间设置状态。推荐从 `three/webgpu` 导入 Three.js 类，代码中的旋转使用弧度。`ThreeStage` 会在首次绘制时等待渲染器初始化。在 Motion Canvas 之外调用 `drawThree` 时，先执行 `await prepareRenderer()`，用 `rendererBackend()` 查询实际后端。仅在节点独占几何体和材质时调用 `disposeMeshes`，纹理由创建者释放。

[数学包](../plugins/math/src/core/index.ts)提供以下接口。

- `yield* derive(latex, lines, seconds)` 在已有 Motion Canvas `Latex` 节点上按行推导，时长按每次变换计算。
- `sampleCurve(fn, [min, max], segments)` 将自定义函数采样为点列。用 `new MathGraphic(spec, () => ({color, progress}))` 绘制曲线等图形。
- `fftTrace(samples)` 接受实数或复数对，返回位反转排列、每级旋转因子、蝶形索引、中间值和最终频谱。
- `rayTrace(origin, direction, spheres, maxBounces)` 记录每段光线、最近命中和反射方向。`voxelTrace(origin, direction, size)` 记录每格的进入与离开距离。只碰到棱或顶点的零长度交段会跳过。
- `stepAt(steps, progress)` 取得当前步骤、索引和步骤内进度，可配合代码高亮或自定义标注。

要复用结构化场景，可从 [动效模块](../src/motion/index.ts)导入 `motionSchema`、`addMotion` 或 `makeMotionScene`。先用 `motionSchema.parse(input)` 校验，再按内容传入 `{ three, math }` 模块。直接导入源码的场景自行管理依赖。

## 为插件提供预设

可按[插件开发流程](./plugins.md)单独发布预设。清单中的 `requires` 声明所用插件，`motions` 声明素材名。例如，插件 `studio.algebra` 依赖 `scenotion.math`，在渲染入口注册以下加载器。

~~~js
export default function activate(ctx) {
  ctx.motion("studio.algebra/matrix", () =>
    ctx.service("scenotion.math").createScene({
      name: "矩阵", duration: 2,
      objects: { a: { kind: "matrix", values: [[1, 0], [0, 1]] } },
    }));
}
~~~

两个服务都提供异步 `createScene(definition)` 和 `load()`。前者按内容组合图层，后者按需载入对应模块。TypeScript 可使用 [SDK](../src/plugins/sdk.ts) 的 `MathService` 和 `ThreeService`。跨包预设须在清单中同时声明两个依赖。

## 验证

运行 `npm test` 验证算法和项目约束。运行 `npm test -- motion` 在临时项目中检查场景编辑、取帧、插件服务和双语导出。运行 `npm test -- ai` 检查 MCP 读写与预演。
