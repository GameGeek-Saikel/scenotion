# 数学与算法动效包

![图标](icon.svg)

在**动效场景**中添加坐标轴和函数曲线，或用公式、向量和矩阵分步演示推导。按源时间设置演示进度。启用**三维动效扩展**后，还能展示光线反射和体素遍历。

## 入口

- [render](src/render.ts)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 math.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![math](previews/math.png)
