# 维护 Motion Canvas UI 分支

**简体中文** · [English](./ui-fork.en.md)

[packages/scenotion-ui](../packages/scenotion-ui) 基于 `@motion-canvas/ui` 3.17.2，保留上游 [MIT 许可证](../packages/scenotion-ui/LICENSE)。本地改动见[分支说明](../packages/scenotion-ui/NOTICE.md)。

## 模块职责

- UI 分支提供工作区入口、`PreviewStage` 和 `NarrationWaveform`。场景树插件复用同一组 Preact 上下文。
- [工作区组件](../editor/workspace/Workspace.tsx)决定使用哪个项目浏览器和编辑器。停用界面外观插件后，组件将插件按钮传给原生项目列表顶栏的 `headerActions` 和编辑器侧栏的 `navigationActions`。
- [工作区](../editor/workspace)管理素材库、预览控件、轨道组和手势。[共享时间轴代码](../src/narration)负责脚本、视频和音频之间的时间换算。

## 构建兼容性

Vite 在同一进程中运行 Motion Canvas 项目加载器和 Scenotion 开发服务器，也负责打包 UI 库及生产场景。编辑场景时可通过热更新查看改动，无需重新构建整个应用。

使用 Node.js 22（至少 22.12）、24 或 26 及以上版本和 npm 10 及以上版本。在仓库根目录运行 `npm ci`。

- Motion Canvas 3.17.2 声明支持 Vite 4 和 5。根目录的 npm `overrides` 指定 Vite 8。[vite.config.ts](../vite.config.ts) 中的适配器转换构建目标、打包选项和场景 JSX 配置。UI 单独使用 Preact 的 JSX 运行时。
- Vite 的对等依赖覆盖项指定 Sass 2。升级上游包时，请重新检查这两项覆盖配置。
- TypeScript 7 检查应用类型并生成 UI 声明。CLIFF 提取器和原生场景编译器使用 TypeScript 6 的 JavaScript API 处理语法树。

修改这些集成后，运行 `npm run build`、`npm test -- types`、`npm test -- unit` 和 `node scripts/tests/test-localization.mjs`。浏览器测试需要 Chrome 或 Edge。

Vite 和 Vitest 配置直接或间接导入的模块应在相对路径中保留扩展名，并只使用 Node.js 能直接擦除的 TypeScript 语法。在 Node.js 26 上运行 `npm exec -- vite build --configLoader native` 验证原生配置加载，再运行 `node scripts/tests/test-motion.mjs` 测试预览和导出。

## 构建 UI 分支

在仓库根目录运行 `npm run build:ui`。Vite 将产物写入 `packages/scenotion-ui/dist`。`npm run serve` 和 `npm run build` 都会自动执行此步骤。

## 维护要求

- 在 `NOTICE.md` 和提交记录中注明上游基准版本及修改。
- 现有入口足以实现功能时，优先使用编辑器组件和自定义节点。
- 升级 Motion Canvas 时，逐项检查本地改动，再将分支变基到新的上游版本。
- 保留[上游 MIT 许可证](../packages/scenotion-ui/LICENSE)，随 Scenotion 的修改一并分发[本项目的 MIT 许可证](../packages/scenotion-ui/LICENSE.scenotion)。
