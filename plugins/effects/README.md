# 特效库

![图标](icon.svg)

在**特效库**中悬停预览视频转场，拖到同轨相邻片段的接缝。也可以选中片段后点击预设。拖动转场两端改变时长，在**检查器**中调整参数或为某个语言单独设置。

## 入口

- [render](src/render.ts)
- [editor](src/editor.tsx)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 effects.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![effects](previews/effects.png)
