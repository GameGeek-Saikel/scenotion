# 脚本与分镜

![图标](icon.svg)

打开**脚本**，写下大纲或正文，为镜头安排时长、台词和声音。在视频预览中截帧作为主图，把镜头固定到时间尺后，悬停标记即可对照分镜。所有语言共用一份脚本。

## 入口

- [editor](src/editor.tsx)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 storyboard.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![storyboard](previews/storyboard.png)

![storyboard-capture](previews/storyboard-capture.png)

![storyboard-marker](previews/storyboard-marker.png)

![storyboard-view](previews/storyboard-view.png)
