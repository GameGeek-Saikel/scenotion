# 界面外观

![图标](icon.svg)

拖动**卡片标题栏**，在高亮区松开即可交换位置或停靠。在**偏好设置 → 风格**调整主题、阴影和动效，在**帮助 → 快捷键**修改按键。停用此插件后，项目将使用 Motion Canvas 编辑器。

## 入口

- [editor](src/editor.ts)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 appearance.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![dark](previews/dark.png)

![light](previews/light.png)

![style](previews/style.png)
