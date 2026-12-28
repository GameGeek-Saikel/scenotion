# 界面语言

![图标](icon.svg)

在**偏好设置 → 常规**选择界面语言。要给当前项目添加译文，打开**项目界面翻译**并导入 CLIFF 词典。未翻译的标签显示简体中文，视频字幕和旁白保持原样。

## 入口

- [editor](src/editor.ts)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 ui-locales.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![language](previews/language.png)
