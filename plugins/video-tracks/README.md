# 视频轨道拓展

![图标](icon.svg)

点击 **V1** 等视频轨头，调整位置、缩放、旋转和不透明度。点击轨道空白处可调整合成后的**视频总线**。各语言共用变换，字幕位置保持不变。停用后参数仍会保留，导出带变换的视频前请重新启用。

## 入口

- [render](src/render.ts)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 video-tracks.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![video-tracks](previews/video-tracks.png)
