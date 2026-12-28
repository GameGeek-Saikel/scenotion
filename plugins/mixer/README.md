# 音频轨道拓展

![图标](icon.svg)

点击**音频轨头**打开调音台，独听一轨，调整增益和声像。添加均衡器或动态处理器后，切换旁路对比效果。在**音频与响度**中设置项目的目标响度。

## 入口

- [editor](src/editor.ts)
- [mix](src/mix.ts)
- [worklet](src/worklet.ts)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 mixer.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![equalizer](previews/equalizer.png)

![mixer](previews/mixer.png)
