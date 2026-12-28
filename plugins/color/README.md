# 色彩管理

![图标](icon.svg)

打开**调色**，在缩略图条选中镜头。用串行节点组合色轮、曲线和 LUT，通过示波器检查亮度和色偏。切换到**时间线**统一调整所有镜头。项目色彩空间和输出转换在**色彩管理**中设置。

## 入口

- [render](src/render.ts)
- [editor](src/editor.tsx)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 color.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![grading](previews/grading.png)

![color](previews/color.png)
