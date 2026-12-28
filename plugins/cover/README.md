# 封面制作

![图标](icon.svg)

打开**封面**，导入图片或截取预览帧，分层排版标题和图形。打开**比例参考框**检查不同裁切范围，再到**导出 → 封面**选择尺寸和编码。设计随项目保存。

## 入口

- [editor](src/editor.tsx)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 cover.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![cover](previews/cover.png)

![cover-export](previews/cover-export.png)

![cover-guides](previews/cover-guides.png)

![cover-encoding](previews/cover-encoding.png)
