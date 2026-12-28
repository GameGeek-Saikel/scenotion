# 硬件加速

![图标](icon.svg)

打开**偏好设置 → 硬件与编解码**查看本机设备及支持的编码格式。分别选择代理、预览和导出的处理方式。复杂片段播放不畅时，可以在时间轴预渲染播放头之后的画面。

## 入口

- [editor](src/editor.ts)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 hardware.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![hardware](previews/hardware.png)
