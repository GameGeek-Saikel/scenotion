# 三维动效扩展

![图标](icon.svg)

在**项目素材 → 动效**中新建场景，添加几何体和灯光。切换到 **JSON**，按对象 ID 设置旋转或相机运动。拖动预览进度条检查运动，再保存到素材库。渲染优先使用 WebGPU，也支持 WebGL 2。

## 入口

- [render](src/render.ts)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 three.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![three](previews/three.png)
