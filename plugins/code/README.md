# 代码演示动效包

![图标](icon.svg)

从**项目素材 → 动效**把演示预设拖到视频轨道。选中片段，在**检查器**里调整标题。停用这些预设后，仍可编写、预览和导出自定义 Motion Canvas TSX 场景。使用 Three.js 时需启用三维动效扩展。

## 入口

- [render](src/render.ts)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 code.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![code](previews/code.png)

![code-inspector](previews/code-inspector.png)
