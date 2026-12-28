# 视频本地化

![图标](icon.svg)

打开**项目设置 → 视频本地化**，添加语言、导入 CLIFF 译文并关联地区素材。在**预览**的语言菜单中并排对照两个版本，检查字幕断行、画面文字和旁白节奏。

## 入口

- [render](src/render.ts)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 video-locales.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![video](previews/video.png)
