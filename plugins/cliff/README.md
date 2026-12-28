# CLIFF

![图标](icon.svg)

从**项目设置**下载翻译模板，保留条目标识并填写译文。导入时，CLIFF 1.2 会校验文档结构，供**界面语言**和**视频本地化**匹配译文与素材。停用此服务会同时停用这两个插件。

## 入口

- [shared](src/shared.ts)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 cliff.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![cliff](previews/cliff.png)
