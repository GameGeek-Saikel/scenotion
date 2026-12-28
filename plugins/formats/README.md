# 格式拓展

![图标](icon.svg)

在**导出**页选择 HEVC、AV1 或 ProRes 等编码，按交付用途设置容器和质量。搭配**封面制作**可读写 AVIF 和 JPEG XL 图片。停用后，已导入的素材仍可使用。

## 入口

- [shared](src/shared.ts)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 formats.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![formats](previews/formats.png)
