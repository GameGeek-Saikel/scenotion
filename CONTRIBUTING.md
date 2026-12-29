# 贡献指南

**简体中文** · [English](./CONTRIBUTING.en.md)

Scenotion 是基于 Motion Canvas 的插件式视频编辑器。请尽量精简宿主接口，并为接口定义类型。开发前可先阅读[插件教程](./docs/plugin-tutorial.md)和[宿主维护指南](./docs/plugin-maintenance.md)。

## 验证改动

在仓库根目录运行以下命令。提交拉取请求时，请说明手动验证了哪些操作。

~~~bash
npm ci
npm run check:licenses
npm run check
npm test -- types
npm test
npm run build
npm run serve
~~~

运行 `npm test -- --list` 查看集成测试模块。`npm test -- localization plugins` 共用一次 UI 构建运行两个模块。用 `npm test -- unit tests/docs.test.ts` 只运行指定的 Vitest 文件。交互开发时可运行 `npm test -- watch`。

CI 在 Windows 和 Linux 上执行到 `npm run build`。浏览器集成测试需单独运行。等集成测试结束后再运行类型检查或构建，这些命令会重建 UI，可能触发测试页面重载。修改预览或导出时，请[按改动选择测试](./docs/narration.md#按改动选择测试)，并在拉取请求中记录浏览器、编码器和回退情况。

## 更新文档

参考 [Google 开发者文档风格指南](https://developers.google.com/style/highlights)，围绕读者要完成的任务编写说明。

- 默认文档使用简体中文。同步更新[中文首页](./README.md)和[英文首页](./README.en.md)。详细步骤只写一次，在其他地方链接到对应章节。
- 标题描述任务或结果，英文标题使用句首大写。链接文字应能说明目标内容。
- 先列前提条件。按顺序执行的操作使用编号列表，独立选项使用项目符号。
- 控件名称与界面一致。控件和快捷键用粗体，路径、命令和标识符用代码格式。
- 待办工作和验收条件写入[剪辑验收记录](./TODO.md)，现有操作写入[剪辑指南](./docs/narration.md)。
- 运行 `npm test` 检查本地链接、章节引用和 npm 命令。在受影响的工作流中逐步验证界面操作。

## 模块边界

`src/` 保存共享模型与剪辑操作，供 `editor/` 和 `server/` 使用。DOM 事件和界面状态归编辑器管理，文件和媒体进程归服务端管理。共享类型使用 `import type`。延迟加载插件实现，确保停用插件后宿主也能启动。

[架构测试](./tests/architecture.test.ts)检查目录间的静态依赖。[插件测试](./scripts/tests/test-plugins.mjs)覆盖加载、拦截和恢复。

导出和预览共用[渲染页面](./server/renderPage.ts)。[导出调度](./server/renderFrames.ts)选择编码器并处理回退，[帧序列和进度统计](./server/renderProgress.ts)只在写入成功后推进进度。计算选区时使用 [`frameRange`](./src/narration/frames.ts)，返回的 `first` 是首帧，`limit` 是结束位置之后的第一帧。

## 提交改动

- 每个拉取请求只处理一项逻辑改动。公开行为、脚本或项目列表变更时同步更新两份 README。
- 请勿修改 `node_modules`。封装代码放在 `editor/`，UI 分支放在 `packages/scenotion-ui/`。能用编辑器组件和自定义节点实现的功能，优先使用这些扩展点。
- 修改 UI 分支时保留上游 MIT 声明，更新 `packages/scenotion-ui/NOTICE.md`，并在提交说明中描述改动。
- 修改预设或注释时序时更新[代码切换预设](./docs/transitions.md)。新增视觉能力时，在 `src/projects/` 中提供演示。
- 场景文字通过 `src/i18n` 读取，编辑器标签通过 `editor/i18n/messages.ts` 读取。插件词典存放在 `plugins/<slug>/locales/<tag>/<slug>.cliff`。增加键后运行 `npm run catalogs:sync`。详见[本地化指南](./docs/localization.md)。
- 二进制和私人素材放在 Git 忽略的本地目录。分发的素材必须允许再分发。新增第三方资源时更新 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
- 请勿提交密钥、语音凭据、私人视频或受限字体。

## 许可证

对 Scenotion 及其 UI 分支的贡献采用 [MIT 许可证](./LICENSE)。请保留第三方版权和许可声明。
